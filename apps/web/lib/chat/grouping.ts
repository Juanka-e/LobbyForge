import { isSameDay } from '@/lib/chat-time';

/**
 * Which messages share one header. Consecutive messages by the same author
 * read as one block: avatar and name once, the following lines tight.
 */

/** A pause longer than this starts a new block. */
export const GROUP_WINDOW_MS = 7 * 60_000;

export interface GroupableMessage {
  /** Who wrote it; two different bots (or webhook names) are two authors. */
  authorKey: string;
  createdAt: string;
  isReply?: boolean;
  mentionsMe?: boolean;
  /** "↳ <user> used /<command>" sits above it. */
  hasInteraction?: boolean;
}

/**
 * Does `message` need its own avatar and name, coming after `previous`?
 * `sameDay` is the reader's calendar; the first paint, which the server
 * rendered, compares UTC days instead (`isSameUtcDay`).
 */
export function startsGroup(
  previous: GroupableMessage | null | undefined,
  message: GroupableMessage,
  sameDay: (a: string, b: string) => boolean = isSameDay
): boolean {
  if (!previous) return true;
  if (message.isReply || message.mentionsMe || message.hasInteraction) return true;
  if (previous.authorKey !== message.authorKey) return true;
  const gap = Date.parse(message.createdAt) - Date.parse(previous.createdAt);
  // NaN (a bad date) fails the comparison and starts a group.
  if (!(gap < GROUP_WINDOW_MS)) return true;
  return !sameDay(previous.createdAt, message.createdAt);
}

export function isSameUtcDay(a: string, b: string): boolean {
  return a.slice(0, 10) === b.slice(0, 10);
}

export function authorKeyOf(message: {
  authorId: string | null;
  blocked?: boolean;
  author: string;
  bot?: { id: string | null; name: string } | null;
  webhook?: { id: string | null } | null;
  app?: { pluginId: string } | null;
}): string {
  if (message.blocked) return 'blocked';
  if (message.bot) return `bot:${message.bot.id ?? message.bot.name}`;
  if (message.webhook) return `webhook:${message.webhook.id ?? ''}:${message.author}`;
  if (message.app) return `app:${message.app.pluginId}`;
  return message.authorId ? `user:${message.authorId}` : 'deleted';
}
