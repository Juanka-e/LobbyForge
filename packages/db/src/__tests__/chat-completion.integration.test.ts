/**
 * Chat completion (0051) against real Postgres: reactions, image
 * attachments, reply previews, search and unread channels.
 *
 * Skipped unless TEST_DATABASE_URL points at a migrated scratch Postgres.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { createDb } from '../client.js';
import {
  addReaction,
  createAttachment,
  createMessage,
  createMessageWithAttachments,
  deleteAttachmentsOfDeletedMessages,
  deleteExpiredUnpostedAttachments,
  getAttachmentAccess,
  getAttachmentBytes,
  getUserChatImageBytes,
  listAttachmentsForMessages,
  listChannelUnread,
  listReactionsForMessages,
  listReactionUsers,
  listReplyPreviews,
  markChannelRead,
  MAX_REACTION_EMOJI_PER_MESSAGE,
  removeReaction,
  searchMessages,
  softDeleteMessage,
} from '../index.js';

const DB_URL = process.env.TEST_DATABASE_URL;
const MB = 1024 * 1024;

describe.skipIf(!DB_URL)('chat completion (integration)', () => {
  const sql = DB_URL ? postgres(DB_URL, { max: 4, onnotice: () => {} }) : (null as unknown as postgres.Sql);
  const db = DB_URL ? createDb(DB_URL) : (null as unknown as ReturnType<typeof createDb>);

  const ada = randomUUID();
  const bora = randomUUID();
  const cem = randomUUID();
  const serverId = randomUUID();
  const general = randomUUID();
  const secret = randomUUID();

  beforeAll(async () => {
    await sql`INSERT INTO users (id, display_name) VALUES (${ada}, 'Ada'), (${bora}, 'Bora'), (${cem}, 'Cem')`;
    await sql`INSERT INTO servers (id, name, owner_user_id) VALUES (${serverId}, 'ChatTest', ${ada})`;
    await sql`INSERT INTO channels (id, server_id, name, type) VALUES (${general}, ${serverId}, 'general', 'text'), (${secret}, ${serverId}, 'secret', 'text')`;
    await sql`
      INSERT INTO memberships (server_id, user_id, nickname, unread_since) VALUES
        (${serverId}, ${ada}, NULL, '2026-01-01'), (${serverId}, ${bora}, 'Kaptan', '2026-01-01'), (${serverId}, ${cem}, '  ', '2026-01-01')`;
  });

  beforeEach(async () => {
    await sql`DELETE FROM messages WHERE channel_id IN (${general}, ${secret})`;
    await sql`DELETE FROM attachments WHERE channel_id IN (${general}, ${secret})`;
    await sql`DELETE FROM channel_read_states WHERE channel_id IN (${general}, ${secret})`;
    await sql`DELETE FROM user_blocks WHERE blocker_user_id IN (${ada}, ${bora}, ${cem})`;
  });

  afterAll(async () => {
    if (!sql) return;
    await sql`DELETE FROM servers WHERE id = ${serverId}`;
    await sql`DELETE FROM users WHERE id IN (${ada}, ${bora}, ${cem})`;
    await sql.end();
  });

  const post = (content: string, userId = ada, channelId = general, extra: Record<string, unknown> = {}) =>
    createMessage(db, { channelId, userId, content, ...extra });
  const upload = async (uploadedBy = ada, channelId = general, bytes = Buffer.from([0, 1, 2, 255]), quotaBytes = 24 * MB) =>
    createAttachment(db, { channelId, uploadedBy, filename: 'kedi.png', mimeType: 'image/png', bytes, width: 2, height: 1, quotaBytes });
  const uploaded = async (...args: Parameters<typeof upload>) => {
    const result = await upload(...args);
    if (!result.ok) throw new Error('quota');
    return result.attachment;
  };

  describe('reactions', () => {
    it('counts per emoji, first used first, and says which are the viewer’s', async () => {
      const one = await post('one');
      const two = await post('two');
      await addReaction(db, { messageId: one.id, userId: bora, emoji: '🎉' });
      await addReaction(db, { messageId: one.id, userId: ada, emoji: '👍' });
      await addReaction(db, { messageId: one.id, userId: bora, emoji: '👍' });
      const page = await listReactionsForMessages(db, [one.id, two.id], ada);
      expect(page.get(one.id)).toEqual([
        { emoji: '🎉', count: 1, me: false },
        { emoji: '👍', count: 2, me: true },
      ]);
      expect(page.has(two.id)).toBe(false);
      expect((await listReactionsForMessages(db, [one.id], null)).get(one.id)!.every((r) => !r.me)).toBe(true);
    });

    it('adding twice or removing what is not there changes nothing', async () => {
      const { id: messageId } = await post('x');
      expect(await addReaction(db, { messageId, userId: ada, emoji: '👍' })).toMatchObject({ ok: true, changed: true });
      expect(await addReaction(db, { messageId, userId: ada, emoji: '👍' })).toMatchObject({
        ok: true,
        changed: false,
        reactions: [{ emoji: '👍', count: 1, me: true }],
      });
      expect(await removeReaction(db, { messageId, userId: bora, emoji: '👍' })).toMatchObject({ ok: true, changed: false });
      expect(await removeReaction(db, { messageId, userId: ada, emoji: '👍' })).toMatchObject({ ok: true, changed: true, reactions: [] });
    });

    it('the limit of different emoji holds when two members add at once; joining one is always possible', async () => {
      const { id: messageId } = await post('busy');
      const emoji = Array.from({ length: MAX_REACTION_EMOJI_PER_MESSAGE + 1 }, (_, i) => String.fromCodePoint(0x1f600 + i));
      for (const e of emoji.slice(0, -2)) await addReaction(db, { messageId, userId: ada, emoji: e });
      const results = await Promise.all([
        addReaction(db, { messageId, userId: ada, emoji: emoji.at(-2)! }),
        addReaction(db, { messageId, userId: bora, emoji: emoji.at(-1)! }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: 'too_many' });
      expect(await addReaction(db, { messageId, userId: bora, emoji: emoji[0]! })).toMatchObject({ ok: true, changed: true });
    });

    it('a deleted message takes no reaction and keeps none', async () => {
      const { id: messageId } = await post('bye');
      await addReaction(db, { messageId, userId: ada, emoji: '👍' });
      await softDeleteMessage(db, messageId);
      expect(await addReaction(db, { messageId, userId: bora, emoji: '👍' })).toEqual({ ok: false, reason: 'not_found' });
      expect((await listReactionsForMessages(db, [messageId], ada)).size).toBe(0);
    });

    it('names who reacted by nickname, without the people left out', async () => {
      const { id: messageId } = await post('who');
      for (const userId of [bora, ada, cem]) await addReaction(db, { messageId, userId, emoji: '👍' });
      expect(await listReactionUsers(db, { messageId, emoji: '👍', serverId })).toEqual([
        { id: bora, displayName: 'Kaptan' },
        { id: ada, displayName: 'Ada' },
        { id: cem, displayName: 'Cem' },
      ]);
      expect((await listReactionUsers(db, { messageId, emoji: '👍', serverId, excludeUserIds: [ada] })).map((u) => u.id)).toEqual([bora, cem]);
    });
  });

  describe('attachments', () => {
    it('stores the exact bytes, posts them in the given order, once', async () => {
      const bytes = Buffer.from(Array.from({ length: 1024 }, (_, i) => i % 256));
      const a = await uploaded(ada, general, bytes);
      const b = await uploaded();
      expect((await getAttachmentBytes(db, a.id))!.equals(bytes)).toBe(true);
      expect((await getAttachmentAccess(db, a.id))).toMatchObject({ channelId: general, uploadedBy: ada, message: null });

      const { message, attachments } = await createMessageWithAttachments(db, {
        channelId: general, userId: ada, content: '', attachmentIds: [b.id, a.id.toUpperCase()],
      });
      expect(message.content).toBe('');
      expect(attachments.map((x) => x.id)).toEqual([b.id, a.id]);
      const listed = await listAttachmentsForMessages(db, [message.id]);
      expect(listed.get(message.id)!.map((x) => x.id)).toEqual([b.id, a.id]);
      expect(listed.get(message.id)![1]).toEqual({ id: a.id, filename: 'kedi.png', mimeType: 'image/png', sizeBytes: 1024, width: 2, height: 1 });
      expect((await getAttachmentAccess(db, a.id))!.message).toMatchObject({ id: message.id, userId: ada, deletedAt: null });

      await expect(
        createMessageWithAttachments(db, { channelId: general, userId: ada, content: 'again', attachmentIds: [a.id] })
      ).rejects.toMatchObject({ code: 'invalid_attachment' });
    });

    it('refuses someone else’s, another channel’s, an expired and an unknown upload — and leaves no message', async () => {
      const mine = await uploaded();
      const boras = await uploaded(bora);
      const elsewhere = await uploaded(ada, secret);
      const old = await uploaded();
      await sql`UPDATE attachments SET created_at = now() - interval '25 hours' WHERE id = ${old.id}`;
      for (const bad of [boras.id, elsewhere.id, old.id, randomUUID()]) {
        await expect(
          createMessageWithAttachments(db, { channelId: general, userId: ada, content: 'no', attachmentIds: [mine.id, bad] })
        ).rejects.toMatchObject({ code: 'invalid_attachment' });
      }
      expect(await sql`SELECT 1 FROM messages WHERE channel_id = ${general}`).toHaveLength(0);
      expect((await getAttachmentAccess(db, mine.id))!.message).toBeNull();
    });

    it('two messages claiming one upload at once: one wins', async () => {
      const { id } = await uploaded();
      const results = await Promise.allSettled(
        [1, 2].map(() => createMessageWithAttachments(db, { channelId: general, userId: ada, content: 'mine', attachmentIds: [id] }))
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await sql`SELECT 1 FROM messages WHERE channel_id = ${general}`).toHaveLength(1);
    });

    it('counts against the quota, also when several arrive at once; deleting the message frees it', async () => {
      const before = await getUserChatImageBytes(db, cem);
      const results = await Promise.all([1, 2, 3].map(() => upload(cem, general, Buffer.alloc(1000, 1), 2500)));
      expect(results.filter((r) => r.ok)).toHaveLength(2);
      expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: 'quota', usedBytes: 2000 });
      expect((await getUserChatImageBytes(db, cem)) - before).toBe(2000);

      const ids = results.flatMap((r) => (r.ok ? [r.attachment.id] : []));
      const { message } = await createMessageWithAttachments(db, { channelId: general, userId: cem, content: '', attachmentIds: ids });
      await softDeleteMessage(db, message.id);
      expect(await getUserChatImageBytes(db, cem)).toBe(before);
      expect(await getAttachmentAccess(db, ids[0]!)).toBeNull();
      expect(await getAttachmentBytes(db, ids[0]!)).toBeNull();
    });

    it('sweeps uploads nobody posted after 24 hours, and only those', async () => {
      const fresh = await uploaded();
      const stale = await uploaded();
      const posted = await uploaded();
      await createMessageWithAttachments(db, { channelId: general, userId: ada, content: '', attachmentIds: [posted.id] });
      await sql`UPDATE attachments SET created_at = now() - interval '25 hours' WHERE id IN (${stale.id}, ${posted.id})`;
      expect(await deleteExpiredUnpostedAttachments(db)).toBe(1);
      expect(await getAttachmentAccess(db, stale.id)).toBeNull();
      expect(await getAttachmentBytes(db, stale.id)).toBeNull();
      expect(await getAttachmentAccess(db, fresh.id)).not.toBeNull();
      expect(await getAttachmentAccess(db, posted.id)).not.toBeNull();
    });

    it('a message deleted by the previous version (a rollback) gives up its images later', async () => {
      const [kept, orphan] = [await uploaded(), await uploaded()];
      await createMessageWithAttachments(db, { channelId: general, userId: ada, content: '', attachmentIds: [kept.id] });
      const { message } = await createMessageWithAttachments(db, { channelId: general, userId: ada, content: '', attachmentIds: [orphan.id] });
      await sql`UPDATE messages SET deleted_at = now() WHERE id = ${message.id}`;
      expect(await deleteAttachmentsOfDeletedMessages(db)).toBe(1);
      expect(await getAttachmentBytes(db, orphan.id)).toBeNull();
      expect(await getAttachmentAccess(db, kept.id)).not.toBeNull();
    });
  });

  it('reply previews: nickname, 200 whole characters, deleted ones without words', async () => {
    const long = await post('🙂'.repeat(300), bora);
    const gone = await post('a secret', ada);
    await softDeleteMessage(db, gone.id);
    const image = await uploaded();
    const { message: picture } = await createMessageWithAttachments(db, { channelId: general, userId: ada, content: '', attachmentIds: [image.id] });
    const previews = await listReplyPreviews(db, { serverId, messageIds: [long.id, gone.id, picture.id] });
    expect(previews.get(long.id)).toMatchObject({ authorName: 'Kaptan', content: '🙂'.repeat(200), deleted: false, hasAttachments: false });
    expect(previews.get(gone.id)).toMatchObject({ content: '', deleted: true });
    expect(previews.get(picture.id)).toMatchObject({ authorName: 'Ada', content: '', hasAttachments: true });
  });

  describe('search', () => {
    const search = async (terms: string[], extra: Partial<Parameters<typeof searchMessages>[1]> = {}) =>
      (await searchMessages(db, { channelIds: [general], terms, ...extra })).messages.map((m) => m.content);

    it('needs every term, in any case, and folds the Turkish i’s', async () => {
      await post('İSTANBUL akşamı');
      await post('istanbul sabahı');
      await post('Ankara');
      expect(await search(['istanbul'])).toEqual(['istanbul sabahı', 'İSTANBUL akşamı']);
      expect(await search(['ıstanbul', 'AKŞAM'])).toEqual(['İSTANBUL akşamı']);
      expect(await search(['istanbul', 'ankara'])).toEqual([]);
    });

    it('treats %, _ and \\ as characters', async () => {
      await post('100% sure');
      await post('100 sure');
      await post('snake_case');
      await post('snakeXcase');
      await post('C:\\temp');
      expect(await search(['100%'])).toEqual(['100% sure']);
      expect(await search(['e_c'])).toEqual(['snake_case']);
      expect(await search([':\\t'])).toEqual(['C:\\temp']);
      expect(await search(['%%'])).toEqual([]);
    });

    it('stays in the given channels, without deleted messages or excluded authors; bots stay', async () => {
      await post('needle visible');
      await post('needle hidden channel', ada, secret);
      await post('needle blocked', bora);
      await softDeleteMessage(db, (await post('needle deleted')).id);
      await sql`INSERT INTO messages (channel_id, content, metadata) VALUES (${general}, 'needle webhook', '{"webhook":{"id":"x","name":"CI"}}')`;
      expect((await search(['needle'], { excludeUserIds: [bora] })).sort()).toEqual(['needle visible', 'needle webhook']);
      expect(await searchMessages(db, { channelIds: [], terms: ['needle'] })).toEqual({ messages: [], hasMore: false });
      expect(await searchMessages(db, { channelIds: [general], terms: [] })).toEqual({ messages: [], hasMore: false });
    });

    it('lists pinned messages without a term, and pinned ones matching a term', async () => {
      const pin = { metadata: { $pinnedAt: '2026-12-01T00:00:00Z', $pinnedBy: ada } };
      await post('rules', ada, general, pin);
      await post('schedule', ada, general, pin);
      await post('schedule, not pinned');
      expect(await search([], { pinned: true })).toEqual(['schedule', 'rules']);
      expect(await search(['schedule'], { pinned: true })).toEqual(['schedule']);
    });

    it('pages back without losing or repeating a message that shares a millisecond', async () => {
      await sql`
        INSERT INTO messages (channel_id, user_id, content, created_at)
        SELECT ${general}, ${ada}, 'page ' || n, timestamptz '2026-10-01 10:00:00.5+00' + make_interval(secs => (n / 3) * 0.001) + (n % 3) * interval '1 microsecond'
        FROM generate_series(0, 9) n`;
      const seen: string[] = [];
      let before: Date | undefined;
      for (let i = 0; i < 10; i += 1) {
        const page = await searchMessages(db, { channelIds: [general], terms: ['page'], limit: 2, ...(before ? { before } : {}) });
        seen.push(...page.messages.map((m) => m.content));
        if (!page.hasMore) break;
        before = page.messages.at(-1)!.createdAt;
      }
      expect(seen).toHaveLength(10);
      expect(new Set(seen).size).toBe(10);
    });

    it('a page found among the newest messages alone misses nothing, in a busy and in a quiet channel', async () => {
      await sql`INSERT INTO messages (channel_id, user_id, content, created_at)
        SELECT ${general}, ${bora}, 'common ' || g, now() - g * interval '1 second' FROM generate_series(1, 1500) g`;
      await sql`INSERT INTO messages (channel_id, user_id, content, created_at)
        SELECT ${secret}, ${bora}, 'common old ' || g, now() - g * interval '1 hour' FROM generate_series(1, 40) g`;
      const expected = await sql`SELECT id FROM messages WHERE content LIKE 'common%' ORDER BY created_at DESC, id DESC`;
      const seen: string[] = [];
      let before: Date | undefined;
      for (let more = true; more; ) {
        const page = await searchMessages(db, { channelIds: [general, secret], terms: ['common'], limit: 50, before, recentWindow: 500 });
        seen.push(...page.messages.map((m) => m.id));
        before = page.messages[page.messages.length - 1]!.createdAt;
        more = page.hasMore;
      }
      expect(seen).toEqual(expected.map((r) => r.id));
    });

    it('works, and can be migrated, without the trigram index', async () => {
      await post('no index needed');
      const migration = readFileSync(join(__dirname, '..', '..', 'drizzle', '0051_chat_completion.sql'), 'utf8');
      const block = migration.split('--> statement-breakpoint').find((part) => part.includes('pg_trgm;'))!;
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(51)`;
        await tx`DROP INDEX idx_messages_content_search`;
        await tx`DROP EXTENSION pg_trgm`;
        await tx`CREATE ROLE lf_weak_test`;
        await tx`GRANT USAGE ON SCHEMA public TO lf_weak_test`;
        await tx`SET LOCAL ROLE lf_weak_test`;
        await tx.unsafe(block);
        await tx`RESET ROLE`;
        expect(await tx`SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'`).toHaveLength(0);
        const found = await tx`SELECT 1 FROM messages WHERE lower(translate(content, 'İIı', 'iii')) LIKE '%index%'`;
        expect(found.length).toBeGreaterThan(0);
        throw new Error('roll back');
      }).catch((err: Error) => {
        if (err.message !== 'roll back') throw err;
      });
    });
  });

  describe('unread', () => {
    const unread = (userId: string) => listChannelUnread(db, { serverId, userId, channelIds: [general, secret] });
    const of = async (userId: string, channelId = general) => (await unread(userId)).find((c) => c.channelId === channelId)!;

    it('counts what others wrote since the last read; own, deleted and blocked messages do not count', async () => {
      await post('mine', ada);
      await post('from bora', bora);
      await softDeleteMessage(db, (await post('gone', bora)).id);
      await post('from cem', cem);
      expect(await of(ada)).toEqual({ channelId: general, unread: 2, mentions: 0 });
      await sql`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES (${ada}, ${cem})`;
      expect((await of(ada)).unread).toBe(1);

      await markChannelRead(db, { userId: ada, channelId: general });
      expect(await unread(ada)).toEqual(expect.arrayContaining([
        { channelId: general, unread: 0, mentions: 0 },
        { channelId: secret, unread: 0, mentions: 0 },
      ]));
      await post('after', bora);
      expect((await of(ada)).unread).toBe(1);
      expect((await of(cem)).unread).toBe(3);
    });

    it('counts messages that name the member or everyone as mentions', async () => {
      await post('hi @Ada', bora, general, { metadata: { mentions: [{ userId: ada, text: 'Ada' }] } });
      await post('hey @everyone!', bora);
      await post('(@HERE)', bora);
      await post('mail ada@everyone.example, @everyones', bora);
      expect(await of(ada)).toEqual({ channelId: general, unread: 4, mentions: 3 });
      expect((await of(cem)).mentions).toBe(2);
    });

    it('nothing from before the membership is unread, and reading never moves back', async () => {
      await post('old', bora);
      await sql`UPDATE memberships SET unread_since = now() WHERE user_id = ${cem} AND server_id = ${serverId}`;
      expect((await of(cem)).unread).toBe(0);
      await sql`INSERT INTO channel_read_states (user_id, channel_id, last_read_at) VALUES (${ada}, ${general}, now() + interval '1 hour')`;
      await markChannelRead(db, { userId: ada, channelId: general });
      const [row] = await sql`SELECT last_read_at > now() + interval '30 minutes' AS ahead FROM channel_read_states WHERE user_id = ${ada}`;
      expect(row!.ahead).toBe(true);
    });
  });

  it('the role backfill lets message-sending roles react and leaves locked ones alone', async () => {
    const migration = readFileSync(join(__dirname, '..', '..', 'drizzle', '0051_chat_completion.sql'), 'utf8');
    const backfill = migration.slice(migration.indexOf('UPDATE "roles"')).split('--> statement-breakpoint')[0]!;
    await sql`
      INSERT INTO roles (server_id, name, permissions) VALUES
        (${serverId}, '@everyone', '["send_messages","speak"]'), (${serverId}, 'Reader', '["read_message_history"]'),
        (${serverId}, 'Has it', '["send_messages","add_reactions"]')`;
    await sql.unsafe(backfill);
    await sql.unsafe(backfill);
    const rows = await sql`SELECT name, permissions FROM roles WHERE server_id = ${serverId} ORDER BY name`;
    expect(Object.fromEntries(rows.map((r) => [r.name, r.permissions]))).toEqual({
      '@everyone': ['send_messages', 'speak', 'add_reactions'],
      'Has it': ['send_messages', 'add_reactions'],
      Reader: ['read_message_history'],
    });
  });
});
