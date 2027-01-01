/**
 * 0051_chat_completion — the migration file, journal and snapshot, read from
 * disk (no database). What the SQL and the queries do is tested against
 * Postgres in chat-completion.integration.test.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { attachmentBlobs, attachments, channelReadStates, memberships } from '../schema.js';
import { escapeLikePattern } from '../queries/messageSearch.js';

const drizzleDir = join(__dirname, '..', '..', 'drizzle');
const sql = readFileSync(join(drizzleDir, '0051_chat_completion.sql'), 'utf8').replace(/\r\n/g, '\n');

const statements = sql
  .split('--> statement-breakpoint')
  .map((part) => part.replace(/^\s*--.*$/gm, '').trim())
  .filter(Boolean);

describe('0051_chat_completion', () => {
  it('is expand-only and idempotent', () => {
    expect(sql).not.toMatch(/DROP |DELETE FROM|RENAME|TRUNCATE|ALTER TABLE "messages"/);
    for (const statement of statements) {
      if (/^(CREATE|ALTER TABLE "\w+" ADD COLUMN)/.test(statement)) expect(statement).toContain('IF NOT EXISTS');
    }
  });

  it('keeps the bytes in their own table and nothing of them in `attachments`', () => {
    expect(attachmentBlobs.bytes.getSQLType()).toBe('bytea');
    expect(Object.values(attachments).some((column) => (column as { getSQLType?: () => string }).getSQLType?.() === 'bytea')).toBe(false);
    expect(sql).toContain('REFERENCES "attachments"("id") ON DELETE cascade');
  });

  it('gives existing memberships the upgrade moment as their unread baseline', () => {
    expect(sql).toContain(`ALTER TABLE "memberships" ADD COLUMN IF NOT EXISTS "unread_since" timestamp with time zone DEFAULT now() NOT NULL`);
    expect(memberships.unreadSince.notNull).toBe(true);
    expect(channelReadStates.lastReadAt.notNull).toBe(true);
  });

  it('grants add_reactions only to roles that may send messages', () => {
    const backfill = statements.filter((statement) => statement.startsWith('UPDATE'));
    expect(backfill).toHaveLength(1);
    expect(backfill[0]).toContain(`"permissions" @> '["send_messages"]'::jsonb`);
    expect(backfill[0]).toContain(`NOT ("permissions" @> '["add_reactions"]'::jsonb)`);
  });

  it('survives a database that refuses pg_trgm', () => {
    const search = statements.filter((statement) => statement.includes('trgm'));
    expect(search).toHaveLength(1);
    expect(search[0]).toMatch(/^DO \$\$ BEGIN\s+CREATE EXTENSION IF NOT EXISTS pg_trgm;/);
    expect(search[0]).toContain('EXCEPTION WHEN OTHERS THEN');
  });

  // One transaction, run while the previous version serves: see the file's header.
  it('builds the indexes on messages before any lock that stops readers', () => {
    const slow = statements.flatMap((statement, index) => (statement.includes('ON "messages"') ? [index] : []));
    const blocking = statements.flatMap((statement, index) => (/ALTER TABLE|REFERENCES|UPDATE "/.test(statement) ? [index] : []));
    expect(slow).toHaveLength(2);
    expect(Math.max(...slow)).toBeLessThan(Math.min(...blocking));
    expect(statements[statements.length - 1]).toContain('ALTER TABLE "memberships"');
  });

  it('indexes exactly the expression the search compares', () => {
    const source = readFileSync(join(__dirname, '..', 'queries', 'messageSearch.ts'), 'utf8');
    expect(sql).toContain(`lower(translate("content", 'İIı', 'iii'))`);
    expect(source).toContain("lower(translate(${value}, 'İIı', 'iii'))");
  });

  it('is journal entry 49 and its snapshot chains from 0050', () => {
    const read = (file: string) => JSON.parse(readFileSync(join(drizzleDir, 'meta', file), 'utf8'));
    const entries = read('_journal.json').entries as Array<{ idx: number; tag: string; when: number }>;
    const entry = entries.find((e) => e.tag === '0051_chat_completion')!;
    expect(entry.idx).toBe(49);
    expect(entry.when).toBeGreaterThan(entries.find((e) => e.tag === '0050_profile_fields')!.when);

    const prev = read('0050_snapshot.json');
    const snapshot = read('0051_snapshot.json');
    expect(snapshot.prevId).toBe(prev.id);
    const changed = Object.keys(snapshot.tables).filter(
      (key) => JSON.stringify(snapshot.tables[key]) !== JSON.stringify(prev.tables[key])
    );
    expect(changed.sort()).toEqual([
      'public.attachment_blobs',
      'public.attachments',
      'public.channel_read_states',
      'public.memberships',
      'public.messages',
    ]);
  });
});

describe('escapeLikePattern', () => {
  it('turns LIKE wildcards into plain characters', () => {
    expect(escapeLikePattern('100%_\\x')).toBe('100\\%\\_\\\\x');
    expect(escapeLikePattern('plain')).toBe('plain');
  });
});
