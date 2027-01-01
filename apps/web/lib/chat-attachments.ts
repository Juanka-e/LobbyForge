/**
 * Images in chat, the server half shared by the routes (docs/MESSAGES.md
 * "Attachments"): what an upload may be called, how a message describes it,
 * and the clean-up of uploads nobody posted.
 */
import { deleteAttachmentsOfDeletedMessages, deleteExpiredUnpostedAttachments, type AttachmentRow } from '@lobbyforge/db';
import { getDb } from '@/lib/db';
import type { MessageAttachment } from '@/lib/chat/types';
import type { ImageFormat } from '@/lib/image-validation';

const MAX_FILENAME_LENGTH = 200;
const EXTENSIONS: Record<ImageFormat, readonly string[]> = {
  png: ['png'],
  jpeg: ['jpg', 'jpeg', 'jfif'],
  gif: ['gif'],
  webp: ['webp'],
};

/**
 * The file's name from the `X-Filename` header (URI-encoded): a plain name
 * without a path, control characters or the invisible ones that reorder
 * text ("gnp.exe" reading as "exe.png"), ending in an extension that is
 * true of its content.
 */
export function attachmentFilename(header: string | null, format: ImageFormat): string {
  let name = header ?? '';
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not encoded after all: use it as it came.
  }
  name = name
    .normalize('NFC')
    .split(/[/\\]/)
    .pop()!
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '')
    .replace(/["<>|:*?]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  const extension = /\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1]?.toLowerCase();
  const fits = extension !== undefined && EXTENSIONS[format].includes(extension);
  const suffix = fits ? name.slice(-(extension.length + 1)) : `.${EXTENSIONS[format][0]}`;
  const stem = (fits ? name.slice(0, -suffix.length) : name) || 'image';
  return `${Array.from(stem).slice(0, MAX_FILENAME_LENGTH - suffix.length).join('')}${suffix}`;
}

export function attachmentJson(row: AttachmentRow, where: { serverId: string; channelId: string }): MessageAttachment {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    width: row.width,
    height: row.height,
    url: `/api/servers/${where.serverId}/channels/${where.channelId}/attachments/${row.id}`,
  };
}

const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
let lastSweep = 0;

/**
 * Remove uploads nobody posted within 24 hours. There is no job runner, so
 * ordinary traffic does it: an upload, or a lobby reading its unread
 * counts, at most once per 10 minutes and process. Fire-and-forget. (An
 * expired upload cannot be posted or read before it is swept, either.)
 */
export function sweepUnpostedAttachments(now: number = Date.now()): void {
  if (now - lastSweep < SWEEP_INTERVAL_MS) return;
  const first = lastSweep === 0;
  lastSweep = now;
  void Promise.resolve()
    .then(() => deleteExpiredUnpostedAttachments(getDb()))
    // What the previous version may have left behind, if this start follows a rollback.
    .then(() => (first ? deleteAttachmentsOfDeletedMessages(getDb()) : 0))
    .catch((err: Error) => console.warn(`[attachments] sweep failed: ${err.message}`));
}

/** Test-only. */
export function __resetAttachmentSweep(): void {
  lastSweep = 0;
}
