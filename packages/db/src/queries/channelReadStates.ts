/**
 * Unread channels (docs/MESSAGES.md "Unread").
 *
 * A message is unread for a member when it is newer than the last time they
 * read the channel (`channel_read_states`) and newer than their membership's
 * baseline (`memberships.unread_since`), is not deleted, not their own, and
 * not from someone they blocked.
 */
import { sql } from 'drizzle-orm';
import type { DbClient } from '../client.js';
import { channelReadStates } from '../schema.js';

/**
 * Counting stops here: a badge never shows more than "99+", and a channel
 * left alone for a year must not cost a scan of that year on every poll.
 * Mentions are looked for in the same newest messages.
 */
export const UNREAD_COUNT_CAP = 500;

export interface ChannelUnreadRow {
  channelId: string;
  unread: number;
  mentions: number;
}

/**
 * The unread and mention counts of the given channels (the ones the caller
 * may read), zeros included, in ONE query. A mention is a message that
 * names the member (`metadata.mentions`) or everyone (`@everyone`, `@here`
 * — posting those takes a permission, and bots cannot).
 */
export async function listChannelUnread(
  db: DbClient,
  input: { serverId: string; userId: string; channelIds: readonly string[] }
): Promise<ChannelUnreadRow[]> {
  const ids = [...new Set(input.channelIds)];
  if (ids.length === 0) return [];
  const named = JSON.stringify({ mentions: [{ userId: input.userId }] });
  const rows = await db.execute<{ channelId: string; unread: number; mentions: number }>(sql`
    select "c"."id" as "channelId", "u"."unread", "u"."mentions"
    from unnest(${`{${ids.join(',')}}`}::uuid[]) as "c"("id")
    left join "channel_read_states" "r" on "r"."channel_id" = "c"."id" and "r"."user_id" = ${input.userId}::uuid
    left join "memberships" "ms" on "ms"."server_id" = ${input.serverId}::uuid and "ms"."user_id" = ${input.userId}::uuid
    cross join lateral (
      select count(*)::int as "unread", (count(*) filter (where "w"."mention"))::int as "mentions"
      from (
        select (
          "m"."metadata" @> ${named}::jsonb
          or ("m"."user_id" is not null and "m"."content" ~* '(^|[^[:alnum:]_])[@＠](everyone|here)($|[^[:alnum:]_])')
        ) as "mention"
        from "messages" "m"
        where "m"."channel_id" = "c"."id"
          and "m"."deleted_at" is null
          and "m"."created_at" > greatest("r"."last_read_at", "ms"."unread_since")
          and ("m"."user_id" is null or (
            "m"."user_id" <> ${input.userId}::uuid
            and not exists (
              select 1 from "user_blocks" "b"
              where "b"."blocker_user_id" = ${input.userId}::uuid and "b"."blocked_user_id" = "m"."user_id"
            )
          ))
        order by "m"."created_at" desc
        limit ${sql.raw(String(UNREAD_COUNT_CAP))}
      ) "w"
    ) "u"`);
  return [...rows].map((row) => ({
    channelId: row.channelId,
    unread: Number(row.unread),
    mentions: Number(row.mentions),
  }));
}

/** The member has read the channel up to now (the database's clock). Never moves back. */
export async function markChannelRead(db: DbClient, input: { userId: string; channelId: string }): Promise<void> {
  await db
    .insert(channelReadStates)
    .values({ userId: input.userId, channelId: input.channelId, lastReadAt: sql`clock_timestamp()` })
    .onConflictDoUpdate({
      target: [channelReadStates.userId, channelReadStates.channelId],
      set: { lastReadAt: sql`greatest(${channelReadStates.lastReadAt}, excluded.last_read_at)` },
    });
}
