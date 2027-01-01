'use client';

import { useEffect, useRef } from 'react';

const MIN_INTERVAL_MS = 4_000;

/** The sidebar listens: this channel has no unread messages any more. */
export const CHANNEL_READ_EVENT = 'lf-channel-read';

/**
 * Tell the server the channel has been read up to now — once per newest
 * message, at most every few seconds, and only while the reader is looking
 * at the bottom of it (`reading`). A read still waiting its turn is sent
 * when the channel is left.
 */
export function useMarkRead({
  serverId,
  channelId,
  newestId,
  reading,
  enabled,
}: {
  serverId: string;
  channelId: string;
  newestId: string | null;
  reading: boolean;
  enabled: boolean;
}): void {
  const sentFor = useRef<string | null>(null);
  const lastSent = useRef(0);
  const pending = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled || !reading || !newestId || sentFor.current === newestId) return;
    const send = () => {
      pending.current = null;
      sentFor.current = newestId;
      lastSent.current = Date.now();
      void fetch(`/api/servers/${encodeURIComponent(serverId)}/channels/${encodeURIComponent(channelId)}/read`, {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true,
      })
        .then((res) => {
          if (res.ok) window.dispatchEvent(new CustomEvent(CHANNEL_READ_EVENT, { detail: { serverId, channelId } }));
        })
        .catch(() => {});
    };
    const wait = lastSent.current + MIN_INTERVAL_MS - Date.now();
    if (wait <= 0) {
      send();
      return;
    }
    pending.current = send;
    const timer = window.setTimeout(send, wait);
    return () => window.clearTimeout(timer);
  }, [serverId, channelId, newestId, reading, enabled]);

  const readingRef = useRef(reading);
  readingRef.current = reading;
  useEffect(
    () => () => {
      // Not when the reader had scrolled away: what came since is unread.
      if (readingRef.current) pending.current?.();
    },
    []
  );
}
