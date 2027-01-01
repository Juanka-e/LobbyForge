/**
 * Member bus — "these members changed, re-read them" signals for the lobby
 * (docs/PROFILES.md "Live updates"), and "the lobby itself changed" ones
 * (docs/REALTIME.md "Lobby structure").
 *
 * Topic shape: `lf:{env}:members:{serverId}`; the WS gateway forwards it to
 * `members:{serverId}` subscribers (any member of the server).
 *
 * Like the presence bus, the payload names WHO changed and never what: a
 * profile is projected per viewer (profile visibility, blocks), so the
 * lobby re-reads the named members from
 * `GET /api/servers/{id}/lobby-members?ids=…` instead of trusting a
 * broadcast. The gateway drops anything but the shapes below.
 *
 *   members-changed   joined, or profile / nickname / roles / timeout changed
 *   members-removed   left, kicked or banned
 *   roles-changed     a role itself changed (name, colour, icon, grouping,
 *                     order) or was deleted — re-read the whole list
 *   channels-changed  a channel was made, renamed, moved, restricted or
 *                     deleted — the lobby renders itself again
 *   apps-changed      an app was enabled, disabled or removed — likewise
 *   unread-changed    a message was posted or deleted somewhere — re-read
 *                     `GET /api/servers/{id}/unread`
 *
 * Fire-and-forget: a Redis blip never fails the request that changed
 * something; the lobby also re-reads everything after a reconnect.
 *
 * The three lobby-structure signals (roles, channels, apps) first bump a
 * per-server counter, `lf:{env}:lobby-version:{serverId}`. The gateway
 * replays nothing, so a lobby that went live after the signal never hears
 * it; it compares the counter its page render read with
 * `GET /api/servers/{id}/lobby-version` instead (docs/REALTIME.md "Lobby
 * structure"). Bumped BEFORE the publish: a lobby that went live in between
 * sees the new number, one that was live earlier hears the event.
 */
import { listServerIdsForUser } from '@lobbyforge/db';
import { getDb } from './db';
import { redis as sharedRedis } from './redis';

/** Most ids one event names — the gateway's cap; larger sets go out in chunks. */
export const MEMBER_EVENT_MAX_IDS = 100;

export type MemberBusEvent =
  | { type: 'members-changed' | 'members-removed'; userIds: string[] }
  | { type: 'roles-changed' | 'channels-changed' | 'apps-changed' | 'unread-changed' };

function envPrefix(): string {
  return process.env.NODE_ENV || 'dev';
}

export function memberTopicName(serverId: string): string {
  return `lf:${envPrefix()}:members:${serverId}`;
}

function publish(serverId: string, event: MemberBusEvent): void {
  try {
    sharedRedis.publish(memberTopicName(serverId), JSON.stringify(event)).catch((err: Error) => {
      console.warn(`[member-bus] publish failed for ${serverId}: ${err.message}`);
    });
  } catch (err) {
    console.warn(`[member-bus] publish failed for ${serverId}: ${(err as Error).message}`);
  }
}

export function lobbyVersionKey(serverId: string): string {
  return `lf:${envPrefix()}:lobby-version:${serverId}`;
}

/** Bump the lobby's structure counter, then publish (even when the bump failed). */
function publishStructure(serverId: string, event: MemberBusEvent): void {
  let bump: Promise<unknown>;
  try {
    bump = sharedRedis.incr(lobbyVersionKey(serverId));
  } catch (err) {
    bump = Promise.reject(err);
  }
  bump
    .catch((err: Error) => console.warn(`[member-bus] lobby version not bumped for ${serverId}: ${err.message}`))
    .finally(() => publish(serverId, event));
}

/**
 * How many times the server's lobby structure changed; 0 before the first
 * change, null when Redis cannot say (the lobby then skips the comparison).
 */
export async function readLobbyVersion(serverId: string): Promise<number | null> {
  try {
    const value = await sharedRedis.get(lobbyVersionKey(serverId));
    if (value === null) return 0;
    const version = Number(value);
    return Number.isSafeInteger(version) && version >= 0 ? version : null;
  } catch {
    return null;
  }
}

function publishIds(serverId: string, type: 'members-changed' | 'members-removed', userIds: readonly string[]): void {
  const unique = [...new Set(userIds.filter(Boolean))];
  for (let i = 0; i < unique.length; i += MEMBER_EVENT_MAX_IDS) {
    publish(serverId, { type, userIds: unique.slice(i, i + MEMBER_EVENT_MAX_IDS) });
  }
}

/** Joined, or their profile, nickname, roles or timeout changed. */
export function publishMembersChanged(serverId: string, userIds: readonly string[]): void {
  publishIds(serverId, 'members-changed', userIds);
}

/** Left, kicked or banned. */
export function publishMembersRemoved(serverId: string, userIds: readonly string[]): void {
  publishIds(serverId, 'members-removed', userIds);
}

/** A role changed or went away: every member list of the server re-reads. */
export function publishRolesChanged(serverId: string): void {
  publishStructure(serverId, { type: 'roles-changed' });
}

/**
 * A channel was made, renamed, moved, restricted or deleted: every open
 * lobby of the server renders again (each with its own visibility rules),
 * so the sidebar shows it without a reload.
 */
export function publishChannelsChanged(serverId: string): void {
  publishStructure(serverId, { type: 'channels-changed' });
}

/** An app was enabled, disabled or removed: the lobbies' Activities lists follow. */
export function publishAppsChanged(serverId: string): void {
  publishStructure(serverId, { type: 'apps-changed' });
}

/** At most one `unread-changed` per server in this time, across all web processes. */
export const UNREAD_SIGNAL_INTERVAL_MS = 3_000;

/** Servers with a delayed signal on its way: it covers everything posted until it leaves. */
const pendingUnread = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * A message was posted or deleted: lobbies re-read their unread counts.
 * The event names no channel (a private one must not show), and is held
 * back to one per `UNREAD_SIGNAL_INTERVAL_MS`: the first message signals at
 * once, whatever follows in the interval is covered by one more signal at
 * its end — so the last message of a burst is never missed.
 */
export function publishUnreadChanged(serverId: string): void {
  if (pendingUnread.has(serverId)) return;
  void signalUnread(serverId, true);
}

async function signalUnread(serverId: string, mayWait: boolean): Promise<void> {
  const key = `lf:${envPrefix()}:unread-signal:${serverId}`;
  try {
    if ((await sharedRedis.set(key, '1', 'PX', UNREAD_SIGNAL_INTERVAL_MS, 'NX')) === 'OK') {
      publish(serverId, { type: 'unread-changed' });
      return;
    }
    // After waiting, a taken key means another process signalled in the
    // meantime — later than the message this one was for.
    if (!mayWait || pendingUnread.has(serverId)) return;
    const left = await sharedRedis.pttl(key);
    if (pendingUnread.has(serverId)) return;
    const timer = setTimeout(() => {
      pendingUnread.delete(serverId);
      void signalUnread(serverId, false);
    }, Math.max(left, 0) + 20);
    timer.unref?.();
    pendingUnread.set(serverId, timer);
  } catch (err) {
    console.warn(`[member-bus] unread signal failed for ${serverId}: ${(err as Error).message}`);
  }
}

/**
 * The account's own profile changed (name, handle, pronouns, colour,
 * avatar, banner, about, status): every community it belongs to hears it.
 * Best effort, after the response is decided — a failed lookup only means
 * the other lobbies catch up on their next reconnect or reload.
 */
export function publishProfileChanged(userId: string): void {
  // Never throws into the request that saved the profile — not even
  // synchronously (a database client that cannot be built).
  Promise.resolve()
    .then(() => listServerIdsForUser(getDb(), userId))
    .then((serverIds) => {
      for (const serverId of serverIds) publishMembersChanged(serverId, [userId]);
    })
    .catch((err: Error) => {
      console.warn(`[member-bus] server lookup failed: ${err.message}`);
    });
}
