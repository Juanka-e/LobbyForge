import type { MessageAttachment, MessageReaction, ReplyPreview } from './types';

/**
 * Readers for the newer parts of a message payload (REST, realtime, the
 * server render). A payload from an older server or a bot may lack any of
 * them, and nothing from the wire is trusted to have the right shape:
 * anything malformed reads as absent.
 */

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function asReplyPreview(value: unknown): ReplyPreview | null {
  const raw = record(value);
  if (!raw || typeof raw.id !== 'string') return null;
  return {
    id: raw.id,
    userId: typeof raw.userId === 'string' ? raw.userId : null,
    authorName: typeof raw.authorName === 'string' ? raw.authorName : null,
    content: typeof raw.content === 'string' ? raw.content : '',
    ...(raw.deleted === true ? { deleted: true } : {}),
    ...(raw.blocked === true ? { blocked: true } : {}),
    ...(raw.hasAttachments === true ? { hasAttachments: true } : {}),
  };
}

/** An emoji, a handful of code points: anything longer is not one. */
const MAX_EMOJI_LENGTH = 40;

/** `[{ emoji, count, me? }]`; `me` is absent on realtime updates (public counts only). */
export function asReactions(value: unknown): MessageReaction[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: MessageReaction[] = [];
  for (const entry of value) {
    const raw = record(entry);
    if (!raw || typeof raw.emoji !== 'string' || !raw.emoji || raw.emoji.length > MAX_EMOJI_LENGTH) continue;
    if (typeof raw.count !== 'number' || !(raw.count > 0) || seen.has(raw.emoji)) continue;
    seen.add(raw.emoji);
    out.push({ emoji: raw.emoji, count: Math.floor(raw.count), me: raw.me === true });
  }
  return out;
}

function dimension(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** Images on a message. Only same-origin paths: a message must never make a browser call another host. */
export function asAttachments(value: unknown): MessageAttachment[] {
  if (!Array.isArray(value)) return [];
  const out: MessageAttachment[] = [];
  for (const entry of value) {
    const one = asAttachment(entry);
    if (one) out.push(one);
  }
  return out;
}

export function asAttachment(value: unknown): MessageAttachment | null {
  const raw = record(value);
  if (!raw || typeof raw.id !== 'string' || typeof raw.url !== 'string') return null;
  if (!/^\/(?![/\\])/.test(raw.url)) return null;
  const width = dimension(raw.width);
  const height = dimension(raw.height);
  return {
    id: raw.id,
    url: raw.url,
    filename: typeof raw.filename === 'string' ? raw.filename : '',
    mimeType: typeof raw.mimeType === 'string' ? raw.mimeType : '',
    sizeBytes: typeof raw.sizeBytes === 'number' ? raw.sizeBytes : 0,
    width: width && height ? width : null,
    height: width && height ? height : null,
  };
}

export interface ReactionUpdate {
  messageId: string;
  reactions: Array<{ emoji: string; count: number }>;
  actorId: string | null;
  /** When the tally was taken (ms); 0 when the event does not say. */
  at: number;
}

/** The realtime `reaction_update` event; malformed ones are ignored. */
export function asReactionUpdate(value: unknown): ReactionUpdate | null {
  const raw = record(value);
  const id = record(raw?.message)?.id;
  if (!raw || typeof id !== 'string' || !Array.isArray(raw.reactions)) return null;
  return {
    messageId: id,
    reactions: asReactions(raw.reactions),
    actorId: typeof raw.actorId === 'string' ? raw.actorId : null,
    at: (typeof raw.at === 'string' && Date.parse(raw.at)) || 0,
  };
}
