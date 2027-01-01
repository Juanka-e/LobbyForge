/**
 * Message search (docs/MESSAGES.md "Search"): a substring match over the
 * channels the caller passes — the route works out which ones the viewer
 * may read. Deleted messages and the given authors never match.
 *
 * `foldedContent` must stay the expression of the trigram index in
 * migration 0051, or the index is not used. It folds case and the four
 * Turkish i's (İ I ı i) together, on both sides of the comparison, so
 * "istanbul", "İSTANBUL" and "ISTANBUL" find each other.
 */
import { and, desc, inArray, isNull, lt, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { DbClient } from '../client.js';
import { messages } from '../schema.js';
import type { MessageRow } from './messages.js';
import { completeLastMillisecond, inMillisecondOf } from './pagination.js';

/** A search that takes longer is given up (Postgres error 57014). */
const SEARCH_TIMEOUT_MS = 5_000;

/**
 * A word that is in most messages: the trigram index would collect every one
 * of them only to keep the newest 25 (4 s in 600 000 messages). So the newest
 * messages are tried first, this many over all channels together, and the
 * whole history only when they do not fill a page.
 */
const RECENT_WINDOW = 20_000;

const fold = (value: SQL) => sql`lower(translate(${value}, 'İIı', 'iii'))`;
const foldedContent = fold(sql`${messages.content}`);

/** `%`, `_` and `\` in what someone typed are those characters, not wildcards. */
export function escapeLikePattern(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export interface SearchMessagesInput {
  channelIds: readonly string[];
  /** Every term must be in the message. Empty only together with `pinned`. */
  terms: readonly string[];
  /** Only pinned messages. */
  pinned?: boolean;
  excludeUserIds?: Iterable<string>;
  before?: Date;
  limit?: number;
  /** For tests: how many of the newest messages are tried first. */
  recentWindow?: number;
}

/** Newest first. A page is complete to the millisecond (./pagination.ts). */
export async function searchMessages(
  db: DbClient,
  input: SearchMessagesInput
): Promise<{ messages: MessageRow[]; hasMore: boolean }> {
  const channelIds = [...new Set(input.channelIds)];
  const terms = input.terms.filter((term) => term.length > 0);
  if (channelIds.length === 0 || (terms.length === 0 && !input.pinned)) return { messages: [], hasMore: false };
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 50);
  const excluded = [...(input.excludeUserIds ?? [])];

  const filters: SQL[] = [inArray(messages.channelId, channelIds), isNull(messages.deletedAt)];
  for (const term of terms) {
    filters.push(sql`${foldedContent} like ${fold(sql`${`%${escapeLikePattern(term)}%`}::text`)}`);
  }
  // Literally the predicate of `idx_messages_pinned`.
  if (input.pinned) filters.push(sql`${messages.metadata} ? '$pinnedAt'`);
  // A bot, a webhook or an app has no user id; `not in` alone would drop them.
  if (excluded.length > 0) filters.push(or(isNull(messages.userId), notInArray(messages.userId, excluded))!);

  return db.transaction(async (tx) => {
    await tx.execute(sql`set local statement_timeout = ${sql.raw(String(SEARCH_TIMEOUT_MS))}`);
    const select = (where: SQL[], take?: number) => {
      const query = tx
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
        .orderBy(desc(messages.createdAt), desc(messages.id));
      return (take === undefined ? query : query.limit(take)) as unknown as Promise<MessageRow[]>;
    };
    const older = input.before ? [lt(messages.createdAt, input.before)] : [];
    let rows: MessageRow[] = [];
    // (Pins have their own small index.)
    if (!input.pinned) {
      // Back to where the first channel runs out of its share: from there on
      // every channel is complete, so a full page is the right one.
      const share = Math.max(Math.ceil((input.recentWindow ?? RECENT_WINDOW) / channelIds.length), 200);
      const ids = sql.join(channelIds.map((id) => sql`(${id}::uuid)`), sql`, `);
      const until = input.before ? sql`and m.created_at < ${input.before.toISOString()}::timestamptz` : sql``;
      const since = sql`(select max(edge.created_at) from (values ${ids}) as c(id) cross join lateral (
        select m.created_at from messages m where m.channel_id = c.id ${until}
        order by m.created_at desc offset ${share} limit 1) edge)`;
      const [edge] = (await tx.execute(sql`select ${since}::text as since`)) as unknown as Array<{ since: string | null }>;
      if (edge?.since) rows = await select([...filters, ...older, sql`${messages.createdAt} > ${edge.since}::timestamptz`], limit + 1);
    }
    if (rows.length <= limit) rows = await select([...filters, ...older], limit + 1);
    if (rows.length <= limit) return { messages: rows, hasMore: false };

    const page = await completeLastMillisecond(rows.slice(0, limit), limit, (boundary, seenIds) =>
      select([...filters, inMillisecondOf(messages.createdAt, boundary), notInArray(messages.id, seenIds)])
    );
    // The extra row may have been in the page's last millisecond and so be
    // part of the page now; then only another look says whether more follow.
    const last = page[page.length - 1]!.createdAt;
    const hasMore =
      rows[limit]!.createdAt.getTime() < last.getTime() ||
      (await select([...filters, lt(messages.createdAt, last)], 1)).length > 0;
    return { messages: page, hasMore };
  });
}
