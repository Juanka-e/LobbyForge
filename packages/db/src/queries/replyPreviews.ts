/**
 * What a reply shows of the message it answers (docs/MESSAGES.md
 * "Replies"). Raw facts for a page of replies in ONE query; the web app
 * decides per viewer what of it may be shown (blocks) and how a bot's name
 * and default text read.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbClient } from '../client.js';
import { memberships, messages, users } from '../schema.js';

export const REPLY_PREVIEW_LENGTH = 200;

export interface ReplyPreviewRow {
  id: string;
  userId: string | null;
  botId: string | null;
  metadata: Record<string, unknown>;
  /** First `REPLY_PREVIEW_LENGTH` characters; '' when deleted. */
  content: string;
  deleted: boolean;
  /** Nickname in the community, else the account's name; null for a bot, webhook or app. */
  authorName: string | null;
  hasAttachments: boolean;
}

export async function listReplyPreviews(
  db: DbClient,
  input: { serverId: string; messageIds: readonly string[] }
): Promise<Map<string, ReplyPreviewRow>> {
  const out = new Map<string, ReplyPreviewRow>();
  const ids = [...new Set(input.messageIds)];
  if (ids.length === 0) return out;
  const rows = await db
    .select({
      id: messages.id,
      userId: messages.userId,
      botId: messages.botId,
      metadata: messages.metadata,
      content: sql<string>`case when ${messages.deletedAt} is null then left(${messages.content}, ${sql.raw(String(REPLY_PREVIEW_LENGTH))}) else '' end`,
      deleted: sql<boolean>`${messages.deletedAt} is not null`,
      nickname: memberships.nickname,
      displayName: users.displayName,
      hasAttachments: sql<boolean>`exists (select 1 from "attachments" "a" where "a"."message_id" = "messages"."id")`,
    })
    .from(messages)
    .leftJoin(users, eq(users.id, messages.userId))
    .leftJoin(memberships, and(eq(memberships.userId, messages.userId), eq(memberships.serverId, input.serverId)))
    .where(inArray(messages.id, ids));
  for (const { nickname, displayName, ...row } of rows) {
    out.set(row.id, {
      ...row,
      metadata: (row.metadata ?? {}) as Record<string, unknown>,
      authorName: nickname?.trim() || displayName || null,
    });
  }
  return out;
}
