'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getRealtimeClient } from '@/lib/realtime-client';
import { CHANNEL_READ_EVENT } from './chat/useMarkRead';

/**
 * Unread channels (docs/MESSAGES.md): `GET /api/servers/{id}/unread`, read
 * on load, whenever the community says `unread-changed` (a content-free
 * event that names no channel) and when the tab comes back. Everyone gets
 * that event at once, so the re-read is spread over a short random delay.
 */

const JITTER_MIN_MS = 300;
const JITTER_SPREAD_MS = 1_500;

export interface ChannelUnread {
  unread: ReadonlySet<string>;
  mentions: ReadonlyMap<string, number>;
  /** A mention heard live, before the next read. */
  addMention: (channelId: string) => void;
}

interface UnreadRow {
  channelId: string;
  unread: boolean | number;
  mentions: number;
}

export function useChannelUnread(serverId: string | null, activeChannelId: string | null): ChannelUnread {
  const [unread, setUnread] = useState<ReadonlySet<string>>(() => new Set());
  const [mentions, setMentions] = useState<ReadonlyMap<string, number>>(() => new Map());
  /** Counts again soon; set while the feed below is on. */
  const countAgain = useRef<(() => void) | null>(null);
  const activeRef = useRef(activeChannelId);
  activeRef.current = activeChannelId;

  const clear = useCallback((channelId: string) => {
    setUnread((current) => {
      if (!current.has(channelId)) return current;
      const next = new Set(current);
      next.delete(channelId);
      return next;
    });
    setMentions((current) => {
      if (!current.has(channelId)) return current;
      const next = new Map(current);
      next.delete(channelId);
      return next;
    });
  }, []);

  // Opening a channel reads it: clear it here at once; the chat tells the server.
  useEffect(() => {
    if (activeChannelId) clear(activeChannelId);
    // The channel just left may hold messages that came while its reader was
    // further up: it was not counted while it was open.
    countAgain.current?.();
  }, [activeChannelId, clear]);

  // The server has it as read now. Left just after it was read, a channel
  // could otherwise stay marked by counts taken a moment earlier.
  useEffect(() => {
    const onRead = (event: Event) => {
      const detail = (event as CustomEvent<{ serverId?: string; channelId?: string }>).detail;
      if (detail?.serverId === serverId && detail?.channelId) clear(detail.channelId);
    };
    window.addEventListener(CHANNEL_READ_EVENT, onRead);
    return () => window.removeEventListener(CHANNEL_READ_EVENT, onRead);
  }, [serverId, clear]);

  useEffect(() => {
    if (!serverId) return;
    let cancelled = false;
    let timer: number | null = null;

    const read = async () => {
      try {
        const res = await fetch(`/api/servers/${encodeURIComponent(serverId)}/unread`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const body = (await res.json()) as { channels?: UnreadRow[] };
        if (cancelled || !Array.isArray(body.channels)) return;
        const rows = body.channels.filter((row) => row.channelId !== activeRef.current);
        setUnread(new Set(rows.filter((row) => Boolean(row.unread)).map((row) => row.channelId)));
        setMentions(new Map(rows.filter((row) => row.mentions > 0).map((row) => [row.channelId, row.mentions])));
      } catch {
        // The next event reads again.
      }
    };
    const schedule = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        void read();
      }, JITTER_MIN_MS + Math.random() * JITTER_SPREAD_MS);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') schedule();
    };

    void read();
    countAgain.current = schedule;
    const unsubscribe = getRealtimeClient().subscribe(
      `members:${serverId}`,
      (data) => {
        if ((data as { type?: unknown } | null)?.type === 'unread-changed') schedule();
      },
      { onLive: schedule }
    );
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      countAgain.current = null;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      unsubscribe();
    };
  }, [serverId]);

  const addMention = useCallback((channelId: string) => {
    setUnread((current) => (current.has(channelId) ? current : new Set(current).add(channelId)));
    setMentions((current) => new Map(current).set(channelId, (current.get(channelId) ?? 0) + 1));
  }, []);

  return { unread, mentions, addMention };
}
