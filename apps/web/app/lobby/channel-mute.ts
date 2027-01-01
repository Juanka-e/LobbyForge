'use client';

import { useEffect, useState } from 'react';

/** Muting a channel is a per-browser choice; every open view follows it. */

const EVENT = 'lf-channel-muted-changed';
const keyFor = (channelId: string) => `lf-channel-muted:${channelId}`;

export function isChannelMuted(channelId: string): boolean {
  try {
    return window.localStorage.getItem(keyFor(channelId)) === 'true';
  } catch {
    return false;
  }
}

export function setChannelMuted(channelId: string, muted: boolean): void {
  try {
    window.localStorage.setItem(keyFor(channelId), String(muted));
  } catch {
    // Local preference; nothing to keep it in.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** The muted ones among `channelIds`; empty until mounted (SSR has no storage). */
export function useMutedChannels(channelIds: readonly string[]): ReadonlySet<string> {
  const [muted, setMuted] = useState<ReadonlySet<string>>(() => new Set());
  const key = channelIds.join(',');
  useEffect(() => {
    const read = () => setMuted(new Set(key.split(',').filter((id) => id && isChannelMuted(id))));
    read();
    window.addEventListener(EVENT, read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener(EVENT, read);
      window.removeEventListener('storage', read);
    };
  }, [key]);
  return muted;
}
