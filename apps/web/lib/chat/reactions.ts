import type { MessageReaction } from './types';

/** At most this many different emoji on one message (the API's rule). */
export const MAX_DISTINCT_REACTIONS = 20;

/** The viewer adds or removes one emoji: what the chips show until the server answers. */
export function toggledReactions(reactions: readonly MessageReaction[], emoji: string, on: boolean): MessageReaction[] {
  const existing = reactions.find((r) => r.emoji === emoji);
  if (!existing) return on ? [...reactions, { emoji, count: 1, me: true }] : [...reactions];
  if (existing.me === on) return [...reactions];
  return reactions
    .map((r) => (r.emoji === emoji ? { emoji, count: r.count + (on ? 1 : -1), me: on } : r))
    .filter((r) => r.count > 0);
}

/** New public counts over what the viewer knows of their own reactions. */
export function withPublicCounts(
  reactions: readonly MessageReaction[],
  counts: ReadonlyArray<{ emoji: string; count: number }>
): MessageReaction[] {
  const mine = new Set(reactions.filter((r) => r.me).map((r) => r.emoji));
  return counts.map(({ emoji, count }) => ({ emoji, count, me: mine.has(emoji) }));
}

export function sameCounts(
  a: ReadonlyArray<{ emoji: string; count: number }>,
  b: ReadonlyArray<{ emoji: string; count: number }>
): boolean {
  return a.length === b.length && a.every((r, i) => r.emoji === b[i]!.emoji && r.count === b[i]!.count);
}
