/**
 * Emoji reactions on messages (docs/MESSAGES.md "Reactions").
 *
 * One row per (message, member, emoji). The route decides which emoji are
 * allowed and who may react; here every change locks the message row first,
 * so two members adding the 20th and 21st emoji at once cannot both pass
 * the limit, nothing lands on a message deleted in between, and the tally
 * handed back is the one this change produced. `at` is the database's clock
 * read under that lock: of two updates about one message, the later `at`
 * is the newer tally.
 */
import { and, asc, count, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { DbClient } from '../client.js';
import { memberships, messages, reactions, users } from '../schema.js';

/** Most different emoji one message carries. */
export const MAX_REACTION_EMOJI_PER_MESSAGE = 20;
/** Most members `listReactionUsers` names. */
export const MAX_REACTION_USERS = 50;

export interface ReactionTally {
  emoji: string;
  count: number;
  /** The viewer is among them. */
  me: boolean;
}

export type ReactionChange =
  | { ok: true; changed: boolean; reactions: ReactionTally[]; at: Date }
  | { ok: false; reason: 'not_found' | 'too_many' };

type Queryable = Pick<DbClient, 'select'>;

/**
 * The reactions of a page of messages in ONE query, keyed by message id;
 * the emoji used first comes first. Messages without any are left out.
 */
export async function listReactionsForMessages(
  db: Queryable,
  messageIds: readonly string[],
  viewerUserId: string | null
): Promise<Map<string, ReactionTally[]>> {
  const out = new Map<string, ReactionTally[]>();
  const ids = [...new Set(messageIds)];
  if (ids.length === 0) return out;
  const firstUsed = sql`min(${reactions.createdAt})`;
  const rows = await db
    .select({
      messageId: reactions.messageId,
      emoji: reactions.emoji,
      count: count(),
      me: viewerUserId
        ? sql<boolean>`bool_or(${reactions.userId} = ${viewerUserId}::uuid)`
        : sql<boolean>`false`,
    })
    .from(reactions)
    .where(inArray(reactions.messageId, ids))
    .groupBy(reactions.messageId, reactions.emoji)
    .orderBy(asc(firstUsed), asc(reactions.emoji));
  for (const row of rows) {
    const list = out.get(row.messageId) ?? [];
    list.push({ emoji: row.emoji, count: Number(row.count), me: row.me === true });
    out.set(row.messageId, list);
  }
  return out;
}

async function changeReaction(
  db: DbClient,
  input: { messageId: string; userId: string; emoji: string },
  kind: 'add' | 'remove'
): Promise<ReactionChange> {
  const { messageId, userId, emoji } = input;
  return db.transaction(async (tx): Promise<ReactionChange> => {
    // NO KEY UPDATE: waits for other reactions and for a delete, not for
    // replies (whose foreign key only needs the row to stay).
    const [message] = await tx
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.id, messageId), isNull(messages.deletedAt)))
      .for('no key update')
      .limit(1);
    if (!message) return { ok: false, reason: 'not_found' };

    let changed: boolean;
    if (kind === 'add') {
      const used = await tx
        .selectDistinct({ emoji: reactions.emoji })
        .from(reactions)
        .where(eq(reactions.messageId, messageId));
      if (used.length >= MAX_REACTION_EMOJI_PER_MESSAGE && !used.some((row) => row.emoji === emoji)) {
        return { ok: false, reason: 'too_many' };
      }
      const added = await tx
        .insert(reactions)
        .values({ messageId, userId, emoji })
        .onConflictDoNothing()
        .returning({ id: reactions.id });
      changed = added.length > 0;
    } else {
      const removed = await tx
        .delete(reactions)
        .where(and(eq(reactions.messageId, messageId), eq(reactions.userId, userId), eq(reactions.emoji, emoji)))
        .returning({ id: reactions.id });
      changed = removed.length > 0;
    }

    const tally = (await listReactionsForMessages(tx, [messageId], userId)).get(messageId) ?? [];
    const [clock] = await tx
      .select({ at: sql<string>`clock_timestamp()` })
      .from(messages)
      .where(eq(messages.id, messageId));
    return { ok: true, changed, reactions: tally, at: clock ? new Date(clock.at) : new Date() };
  });
}

/** React to a message. Adding the same emoji twice changes nothing. */
export function addReaction(
  db: DbClient,
  input: { messageId: string; userId: string; emoji: string }
): Promise<ReactionChange> {
  return changeReaction(db, input, 'add');
}

/** Take a reaction back; a no-op when there was none. */
export function removeReaction(
  db: DbClient,
  input: { messageId: string; userId: string; emoji: string }
): Promise<ReactionChange> {
  return changeReaction(db, input, 'remove');
}

/**
 * Who reacted with one emoji, first first, by the name they go by in this
 * community. `excludeUserIds`: people the viewer blocked.
 */
export async function listReactionUsers(
  db: DbClient,
  input: { messageId: string; emoji: string; serverId: string; excludeUserIds?: Iterable<string> }
): Promise<Array<{ id: string; displayName: string }>> {
  const excluded = [...(input.excludeUserIds ?? [])];
  const rows = await db
    .select({ id: users.id, displayName: users.displayName, nickname: memberships.nickname })
    .from(reactions)
    .innerJoin(users, eq(users.id, reactions.userId))
    .leftJoin(memberships, and(eq(memberships.userId, reactions.userId), eq(memberships.serverId, input.serverId)))
    .where(
      and(
        eq(reactions.messageId, input.messageId),
        eq(reactions.emoji, input.emoji),
        ...(excluded.length > 0 ? [notInArray(reactions.userId, excluded)] : [])
      )
    )
    .orderBy(asc(reactions.createdAt), asc(reactions.id))
    .limit(MAX_REACTION_USERS);
  return rows.map((row) => ({ id: row.id, displayName: row.nickname?.trim() || row.displayName }));
}
