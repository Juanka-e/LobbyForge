/**
 * Message queries — thin wrappers over the Drizzle client.
 *
 * A "message" is a single text post in a channel. The schema is in
 * `../schema.ts`; see the `messages` table. Notes on the schema that
 * drive the helpers below:
 *
 *   - `channelId` cascades: deleting a channel deletes its messages.
 *   - `userId` is ON DELETE SET NULL: deleting a user preserves their
 *     messages (the row stays, the author is anonymized). The route
 *     layer renders the author as "Deleted User" when `userId` is null.
 *   - `deletedAt` is a soft delete: "the message is gone" is a tombstone
 *     row, not a row removal. The list query always filters on
 *     `deletedAt IS NULL`.
 *   - `replyToId` is a self-FK to `messages.id`. A reply always points
 *     to an earlier message in the same channel — the route layer is
 *     responsible for enforcing that.
 *   - `metadata` is a JSONB blob the server writes (polls, mentions, bot
 *     snapshots, pins). It's read through but not validated at this layer.
 *     Reactions and attachments have tables of their own.
 */
import { and, asc, desc, eq, isNull, lt, notInArray, type SQL } from 'drizzle-orm';
import type { DbClient } from '../client.js';
import { attachments, messages, reactions, users, channels, servers } from '../schema.js';
import { claimAttachments, type AttachmentRow } from './attachments.js';
import { completeLastMillisecond, inMillisecondOf } from './pagination.js';

/** The client, or a transaction of it. */
type Queryable = Pick<DbClient, 'select' | 'insert'>;

export interface MessageRow {
  id: string;
  channelId: string;
  userId: string | null;
  /** 0037: set when a bot wrote the message (userId is then null). */
  botId: string | null;
  content: string;
  metadata: Record<string, unknown>;
  replyToId: string | null;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
}

export interface CreateMessageInput {
  channelId: string;
  /**
   * The author. A member message sets `userId`; a bot message sets
   * `botId` and leaves `userId` null — never both.
   */
  userId: string | null;
  botId?: string | null;
  content: string;
  metadata?: Record<string, unknown>;
  replyToId?: string | null;
}

/**
 * Verify the channel exists and its parent server is not soft-deleted.
 * This is what the route layer calls before letting a caller create a
 * message; it's also what the list / get queries rely on.
 */
async function assertChannelAlive(db: Queryable, channelId: string): Promise<void> {
  const rows = await db
    .select({ id: channels.id })
    .from(channels)
    .innerJoin(servers, eq(servers.id, channels.serverId))
    .where(and(eq(channels.id, channelId), isNull(servers.deletedAt)))
    .limit(1);
  if (rows.length === 0) {
    throw new Error(`Channel ${channelId} does not exist`);
  }
}

/**
 * The error `createMessage` throws for a reply target that does not exist
 * or lives in another channel. It carries `code: 'invalid_reply'` so the
 * route can answer 400 instead of a 500 (security review 2026-10, A12);
 * recognise it by the code, not `instanceof` (a second copy of the package
 * would defeat that).
 */
export const INVALID_REPLY_CODE = 'invalid_reply' as const;

function invalidReplyError(message: string): Error & { code: typeof INVALID_REPLY_CODE } {
  return Object.assign(new Error(message), { code: INVALID_REPLY_CODE });
}

/**
 * Create a message. The `userId` is the materialized UUID from the
 * `lf_guest` cookie's `uid` field; the route layer is responsible for
 * making sure that field is non-null before calling. A bot message
 * (Bot API / built-in bots) passes `userId: null` and its `botId`.
 *
 * The insert is atomic: the FK on `messages.channelId` cascades, so
 * a hard-deleted channel rejects the insert with a constraint error.
 */
export async function createMessage(db: Queryable, input: CreateMessageInput): Promise<MessageRow> {
  const botId = input.botId ?? null;
  if ((input.userId === null) === (botId === null)) {
    throw new Error('createMessage: exactly one of userId and botId must be set');
  }
  await assertChannelAlive(db, input.channelId);

  if (input.replyToId) {
    // Sanity-check: the reply target must exist and live in the same
    // channel. We don't constrain this in the schema (cross-channel
    // replies could be a future feature) so the route layer relies on
    // this helper to enforce the current rule.
    const target = await db
      .select({ channelId: messages.channelId })
      .from(messages)
      .where(eq(messages.id, input.replyToId))
      .limit(1);
    if (target.length === 0) {
      throw invalidReplyError(`Reply target ${input.replyToId} not found`);
    }
    if (target[0]?.channelId !== input.channelId) {
      throw invalidReplyError('Reply target is in a different channel');
    }
  }

  const [row] = await db
    .insert(messages)
    .values({
      channelId: input.channelId,
      userId: input.userId,
      botId,
      content: input.content,
      metadata: input.metadata ?? {},
      replyToId: input.replyToId ?? null,
    })
    .returning();
  if (!row) {
    throw new Error('createMessage: insert returned no rows');
  }
  return row as MessageRow;
}

/**
 * Create a member's message together with the images they uploaded for it,
 * in one transaction: an upload that cannot be posted (code
 * `invalid_attachment`, see ./attachments.ts) leaves no message behind.
 */
export async function createMessageWithAttachments(
  db: DbClient,
  input: CreateMessageInput & { userId: string; attachmentIds: readonly string[] }
): Promise<{ message: MessageRow; attachments: AttachmentRow[] }> {
  const { attachmentIds, ...rest } = input;
  return db.transaction(async (tx) => {
    const message = await createMessage(tx, rest);
    const claimed = await claimAttachments(tx, {
      messageId: message.id,
      channelId: message.channelId,
      userId: input.userId,
      attachmentIds,
    });
    return { message, attachments: claimed };
  });
}

/**
 * Store an app message: a line a game plugin posted with a `chat.post`
 * effect (docs/PLUGIN_SDK.md "Effects"). Like a webhook post it has no
 * author — `user_id` and `bot_id` NULL — and `metadata.app` names the
 * plugin, which is how clients show the App badge. Only the host writes
 * it (members cannot set `metadata.app`: the messages route reserves it).
 */
export async function createAppMessage(
  db: DbClient,
  input: { channelId: string; content: string; metadata: Record<string, unknown> }
): Promise<MessageRow> {
  await assertChannelAlive(db, input.channelId);
  const [row] = await db
    .insert(messages)
    .values({
      channelId: input.channelId,
      userId: null,
      botId: null,
      content: input.content,
      metadata: input.metadata,
      replyToId: null,
    })
    .returning();
  if (!row) throw new Error('createAppMessage: insert returned no rows');
  return row as MessageRow;
}

/**
 * List the messages in a channel, ordered by `createdAt DESC` (newest
 * first — matches what the UI wants to render at the bottom of the
 * scroll). The caller is expected to provide a `before` cursor for
 * pagination; if absent, the most recent `limit` messages are returned.
 *
 * Soft-deleted messages are excluded. Cross-channel / cross-server
 * leakage is prevented by the `assertChannelAlive` check. A full page also
 * carries the rows that share its last row's millisecond (./pagination.ts),
 * so it can run past `limit` by those and the next `before` skips nothing.
 */
export async function listMessagesForChannel(
  db: DbClient,
  channelId: string,
  options: { limit?: number; before?: Date } = {}
): Promise<MessageRow[]> {
  await assertChannelAlive(db, channelId);

  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const filters: SQL[] = [eq(messages.channelId, channelId), isNull(messages.deletedAt)];
  // The cursor is a whole millisecond (a JS Date); this is the same set as
  // `date_trunc('milliseconds', created_at) < before`, and keeps the index.
  if (options.before) filters.push(lt(messages.createdAt, options.before));

  const select = (where: SQL[]) =>
    db
      .select({
        id: messages.id,
        channelId: messages.channelId,
        userId: messages.userId,
        botId: messages.botId,
        content: messages.content,
        metadata: messages.metadata,
        replyToId: messages.replyToId,
        createdAt: messages.createdAt,
        editedAt: messages.editedAt,
        deletedAt: messages.deletedAt,
      })
      .from(messages)
      .where(and(...where))
      // id breaks ties, so the order (and a page's cut) is stable.
      .orderBy(desc(messages.createdAt), desc(messages.id));
  const page = (await select(filters).limit(limit)) as MessageRow[];
  // Security review 2026-10 (A11): the page never ends inside a millisecond
  // (./pagination.ts), so the next `before` skips nothing.
  return completeLastMillisecond(page, limit, async (boundary, seenIds) =>
    (await select([
      ...filters,
      inMillisecondOf(messages.createdAt, boundary),
      ...(seenIds.length > 0 ? [notInArray(messages.id, seenIds)] : []),
    ])) as MessageRow[]
  );
}

/**
 * Fetch a single message. Returns `null` for unknown ids AND for
 * soft-deleted messages (the caller treats both as "you don't see
 * this message"). The `assertChannelAlive` check is skipped here
 * because the route layer already validated the URL's channel;
 * we still filter out messages from soft-deleted parents.
 */
export async function getMessageById(db: DbClient, messageId: string): Promise<MessageRow | null> {
  const rows = await db
    .select({
      id: messages.id,
      channelId: messages.channelId,
      userId: messages.userId,
      botId: messages.botId,
      content: messages.content,
      metadata: messages.metadata,
      replyToId: messages.replyToId,
      createdAt: messages.createdAt,
      editedAt: messages.editedAt,
      deletedAt: messages.deletedAt,
    })
    .from(messages)
    .innerJoin(channels, eq(channels.id, messages.channelId))
    .innerJoin(servers, eq(servers.id, channels.serverId))
    .where(and(eq(messages.id, messageId), isNull(messages.deletedAt), isNull(servers.deletedAt)))
    .limit(1);
  return (rows[0] as MessageRow | undefined) ?? null;
}

export interface UpdateMessageInput {
  content?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Edit a message. Always stamps `editedAt` so the UI can render an
 * "edited at X" badge. Only `content` and `metadata` are mutable;
 * `userId`, `channelId`, `createdAt`, and `replyToId` are immutable.
 *
 * The route layer is expected to have already verified that the
 * caller is the author (or a server owner with edit-any permission).
 */
export async function updateMessage(
  db: DbClient,
  messageId: string,
  input: UpdateMessageInput
): Promise<MessageRow> {
  // Only a new text is an edit: pinning (a metadata write) used to stamp
  // `edited_at` too, so every pinned message read "(edited)".
  const patch: Record<string, unknown> = {};
  if (input.content !== undefined) {
    patch.content = input.content;
    patch.editedAt = new Date();
  }
  if (input.metadata !== undefined) patch.metadata = input.metadata;
  if (Object.keys(patch).length === 0) throw new Error('updateMessage: nothing to update');

  const [row] = await db
    .update(messages)
    .set(patch)
    .where(eq(messages.id, messageId))
    .returning();
  if (!row) {
    throw new Error(`updateMessage: message ${messageId} not found`);
  }
  return row as MessageRow;
}

/**
 * Soft-delete a message. The row stays in the table with a non-null
 * `deletedAt`; the list query filters it out. Idempotent: deleting an
 * already-deleted message is a no-op (the where clause filters it out
 * and the returning array is empty, so we throw).
 *
 * Its images and reactions are really deleted, in the same transaction: a
 * tombstone never reaches their foreign keys, and nobody can read them any
 * more — the images would only keep filling the author's quota.
 */
export async function softDeleteMessage(
  db: DbClient,
  messageId: string,
  now: Date = new Date()
): Promise<void> {
  await db.transaction(async (tx) => {
    const result = await tx
      .update(messages)
      .set({ deletedAt: now })
      .where(and(eq(messages.id, messageId), isNull(messages.deletedAt)))
      .returning({ id: messages.id });
    if (result.length === 0) {
      throw new Error(`softDeleteMessage: message ${messageId} not found or already deleted`);
    }
    await tx.delete(attachments).where(eq(attachments.messageId, messageId));
    await tx.delete(reactions).where(eq(reactions.messageId, messageId));
  });
}

// Re-export `asc` and `users` so the test file can import the same
// shape from one place without re-deriving it.
export { asc, users };
