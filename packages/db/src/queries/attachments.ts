/**
 * Images in chat (docs/MESSAGES.md "Attachments").
 *
 * An upload is stored at once, without a message: it belongs to its
 * uploader and to the channel it was uploaded to. Posting a message claims
 * it (`claimAttachments`, inside createMessage's transaction) — once, by
 * that member, in that channel. Uploads nobody posted are removed after
 * `UNPOSTED_ATTACHMENT_TTL_MS`.
 *
 * The bytes are in `attachment_blobs` and only `getAttachmentBytes` reads
 * them: everything else here returns descriptions.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { DbClient } from '../client.js';
import { attachmentBlobs, attachments, messages } from '../schema.js';
import { getUserChatImageBytes } from './uploadQuota.js';

export const MAX_ATTACHMENTS_PER_MESSAGE = 4;
export const UNPOSTED_ATTACHMENT_TTL_MS = 24 * 60 * 60 * 1000;

/** What a message says about one of its images. */
export interface AttachmentRow {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
}

const attachmentColumns = {
  id: attachments.id,
  filename: attachments.filename,
  mimeType: attachments.mimeType,
  sizeBytes: attachments.sizeBytes,
  width: attachments.width,
  height: attachments.height,
};

export type CreateAttachmentResult =
  | { ok: true; attachment: AttachmentRow }
  | { ok: false; reason: 'quota'; usedBytes: number };

/**
 * Store an upload, unposted. The quota is checked again here, one upload
 * per member at a time (an advisory lock): several at once would each see
 * the same free space.
 */
export async function createAttachment(
  db: DbClient,
  input: {
    channelId: string;
    uploadedBy: string;
    filename: string;
    mimeType: string;
    bytes: Buffer;
    width: number | null;
    height: number | null;
    quotaBytes: number;
  }
): Promise<CreateAttachmentResult> {
  const id = randomUUID();
  return db.transaction(async (tx): Promise<CreateAttachmentResult> => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`lf-upload:${input.uploadedBy}`}, 0))`);
    const usedBytes = await getUserChatImageBytes(tx, input.uploadedBy);
    if (usedBytes + input.bytes.length > input.quotaBytes) return { ok: false, reason: 'quota', usedBytes };
    const [row] = await tx
      .insert(attachments)
      .values({
        id,
        channelId: input.channelId,
        uploadedBy: input.uploadedBy,
        filename: input.filename,
        mimeType: input.mimeType,
        sizeBytes: input.bytes.length,
        storagePath: `db:${id}`,
        width: input.width,
        height: input.height,
      })
      .returning(attachmentColumns);
    if (!row) throw new Error('createAttachment: insert returned no rows');
    await tx.insert(attachmentBlobs).values({ attachmentId: id, bytes: input.bytes });
    return { ok: true, attachment: row };
  });
}

/**
 * The error a message with an unusable attachment id fails with: unknown,
 * someone else's, uploaded to another channel, posted already, or expired.
 * One code for all of them — which one it was is nobody's business but the
 * uploader's. Recognise it by `code`, like `INVALID_REPLY_CODE`.
 */
export const INVALID_ATTACHMENT_CODE = 'invalid_attachment' as const;

type Tx = Parameters<Parameters<DbClient['transaction']>[0]>[0];

/**
 * Attach uploads to a message that was just inserted, in this order. All or
 * nothing: throws (and so rolls the message back) unless every id is an
 * unposted upload of this member in this channel. Two messages claiming
 * one upload at once: the second waits for the first, then finds it posted.
 */
export async function claimAttachments(
  tx: Tx,
  input: { messageId: string; channelId: string; userId: string; attachmentIds: readonly string[]; now?: Date }
): Promise<AttachmentRow[]> {
  const ids = input.attachmentIds.map((id) => id.toLowerCase());
  const oldest = new Date((input.now ?? new Date()).getTime() - UNPOSTED_ATTACHMENT_TTL_MS);
  const order = sql.join(
    ids.map((id, index) => sql`when ${id}::uuid then ${sql.raw(String(index))}`),
    sql` `
  );
  const claimed = await tx
    .update(attachments)
    .set({ messageId: input.messageId, position: sql`case ${attachments.id} ${order} else 0 end` })
    .where(
      and(
        inArray(attachments.id, ids),
        isNull(attachments.messageId),
        eq(attachments.uploadedBy, input.userId),
        eq(attachments.channelId, input.channelId),
        gt(attachments.createdAt, oldest)
      )
    )
    .returning(attachmentColumns);
  if (claimed.length !== ids.length) {
    throw Object.assign(new Error('An attachment cannot be posted'), { code: INVALID_ATTACHMENT_CODE });
  }
  return claimed.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
}

/** The images of a page of messages in ONE query, keyed by message id. */
export async function listAttachmentsForMessages(
  db: DbClient,
  messageIds: readonly string[]
): Promise<Map<string, AttachmentRow[]>> {
  const out = new Map<string, AttachmentRow[]>();
  const ids = [...new Set(messageIds)];
  if (ids.length === 0) return out;
  const rows = await db
    .select({ ...attachmentColumns, messageId: attachments.messageId })
    .from(attachments)
    .where(inArray(attachments.messageId, ids))
    .orderBy(asc(attachments.position), asc(attachments.createdAt), asc(attachments.id));
  for (const { messageId, ...row } of rows) {
    if (!messageId) continue;
    const list = out.get(messageId) ?? [];
    list.push(row);
    out.set(messageId, list);
  }
  return out;
}

export interface AttachmentAccessRow extends AttachmentRow {
  channelId: string | null;
  uploadedBy: string | null;
  createdAt: Date;
  /** The message it was posted in; null while unposted. */
  message: { id: string; channelId: string; userId: string | null; deletedAt: Date | null } | null;
}

/** What the serving route needs to decide — before any byte is read. */
export async function getAttachmentAccess(db: DbClient, attachmentId: string): Promise<AttachmentAccessRow | null> {
  const [row] = await db
    .select({
      ...attachmentColumns,
      channelId: attachments.channelId,
      uploadedBy: attachments.uploadedBy,
      createdAt: attachments.createdAt,
      messageId: messages.id,
      messageChannelId: messages.channelId,
      messageUserId: messages.userId,
      messageDeletedAt: messages.deletedAt,
    })
    .from(attachments)
    .leftJoin(messages, eq(messages.id, attachments.messageId))
    .where(eq(attachments.id, attachmentId))
    .limit(1);
  if (!row) return null;
  const { messageId, messageChannelId, messageUserId, messageDeletedAt, ...rest } = row;
  return {
    ...rest,
    message:
      messageId && messageChannelId
        ? { id: messageId, channelId: messageChannelId, userId: messageUserId, deletedAt: messageDeletedAt }
        : null,
  };
}

export async function getAttachmentBytes(db: DbClient, attachmentId: string): Promise<Buffer | null> {
  const [row] = await db
    .select({ bytes: attachmentBlobs.bytes })
    .from(attachmentBlobs)
    .where(eq(attachmentBlobs.attachmentId, attachmentId))
    .limit(1);
  return row?.bytes ?? null;
}

/** Remove uploads nobody posted in time (their bytes cascade). Returns how many. */
export async function deleteExpiredUnpostedAttachments(
  db: DbClient,
  options: { now?: Date; limit?: number } = {}
): Promise<number> {
  const oldest = new Date((options.now ?? new Date()).getTime() - UNPOSTED_ATTACHMENT_TTL_MS);
  const expired = db
    .select({ id: attachments.id })
    .from(attachments)
    .where(and(isNull(attachments.messageId), lt(attachments.createdAt, oldest)))
    .orderBy(asc(attachments.createdAt))
    .limit(options.limit ?? 200);
  const removed = await db
    .delete(attachments)
    // Checked again on the row itself: it may have been posted meanwhile.
    .where(and(inArray(attachments.id, expired), isNull(attachments.messageId)))
    .returning({ id: attachments.id });
  return removed.length;
}

/**
 * Remove the images of deleted messages. `softDeleteMessage` takes them along;
 * the version before 0051 does not, so a message deleted during an app
 * rollback leaves its images behind, unreadable and counted against their
 * author. Reads every attachment row (not the bytes): once per start is enough.
 */
export async function deleteAttachmentsOfDeletedMessages(db: DbClient): Promise<number> {
  const orphans = db
    .select({ id: attachments.id })
    .from(attachments)
    .innerJoin(messages, eq(messages.id, attachments.messageId))
    .where(isNotNull(messages.deletedAt));
  const removed = await db.delete(attachments).where(inArray(attachments.id, orphans)).returning({ id: attachments.id });
  return removed.length;
}
