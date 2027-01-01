'use client';

import { useEffect, useMemo, useState } from 'react';
import { getRealtimeClient } from '@/lib/realtime-client';

/**
 * Who is in which room, for the sidebar: one shared read of
 * `GET /api/presence` per community, however many components show it (the
 * live strip, the voice list). It polls, and a `presence:{serverId}` event
 * — a content-free "something changed" — reads again sooner.
 */

export const PRESENCE_POLL_MS = 10_000;
/** Minimum gap between event-driven reads. */
const EVENT_REFETCH_MS = 2_000;

interface PresenceEntry {
  userId: string;
  channelId?: string | null;
}

/** channelId → the people in it. */
export type RoomOccupants = Readonly<Record<string, string[]>>;

interface Feed {
  listeners: Set<(rooms: RoomOccupants) => void>;
  latest: RoomOccupants | null;
  stop: () => void;
}

const feeds = new Map<string, Feed>();

function startFeed(serverId: string): Feed {
  const feed: Feed = { listeners: new Set(), latest: null, stop: () => undefined };
  let stopped = false;
  let eventTimer: number | null = null;
  let lastReadAt = 0;

  const read = async () => {
    lastReadAt = Date.now();
    try {
      const res = await fetch(`/api/presence?serverId=${encodeURIComponent(serverId)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok || stopped) return;
      const data = (await res.json()) as { presences?: PresenceEntry[] };
      if (!Array.isArray(data.presences) || stopped) return;
      const rooms: Record<string, string[]> = {};
      for (const entry of data.presences) {
        if (entry.channelId) (rooms[entry.channelId] ??= []).push(entry.userId);
      }
      feed.latest = rooms;
      for (const listener of feed.listeners) listener(rooms);
    } catch {
      // Network hiccup — the next poll reads again.
    }
  };

  void read();
  const poll = window.setInterval(() => void read(), PRESENCE_POLL_MS);
  const unsubscribe = getRealtimeClient().subscribe(`presence:${serverId}`, () => {
    if (eventTimer !== null) return;
    eventTimer = window.setTimeout(() => {
      eventTimer = null;
      void read();
    }, Math.max(0, lastReadAt + EVENT_REFETCH_MS - Date.now()));
  });

  feed.stop = () => {
    stopped = true;
    window.clearInterval(poll);
    if (eventTimer !== null) window.clearTimeout(eventTimer);
    unsubscribe();
  };
  return feed;
}

export function subscribeRoomOccupants(serverId: string, listener: (rooms: RoomOccupants) => void): () => void {
  let feed = feeds.get(serverId);
  if (!feed) {
    feed = startFeed(serverId);
    feeds.set(serverId, feed);
  }
  const current = feed;
  current.listeners.add(listener);
  if (current.latest) listener(current.latest);
  return () => {
    current.listeners.delete(listener);
    if (current.listeners.size === 0) {
      current.stop();
      if (feeds.get(serverId) === current) feeds.delete(serverId);
    }
  };
}

/** The occupants of `channelIds` only, live. Starts from what the page rendered. */
export function useRoomOccupants(
  serverId: string,
  channelIds: readonly string[],
  initial: RoomOccupants
): RoomOccupants {
  const [rooms, setRooms] = useState<RoomOccupants>(initial);
  useEffect(() => subscribeRoomOccupants(serverId, setRooms), [serverId]);
  const key = channelIds.join(',');
  return useMemo(() => {
    const wanted = new Set(key.split(','));
    return Object.fromEntries(Object.entries(rooms).filter(([id]) => wanted.has(id)));
  }, [rooms, key]);
}
