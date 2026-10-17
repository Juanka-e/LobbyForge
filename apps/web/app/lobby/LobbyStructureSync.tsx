'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { getRealtimeClient } from '@/lib/realtime-client';

/**
 * Keeps the lobby's own structure live (docs/REALTIME.md "Lobby
 * structure"): a channel made, renamed, moved, restricted or deleted, and
 * an app enabled, disabled or removed, show up in every open lobby of the
 * community without a reload — the owner's own lobby behind the settings
 * window included.
 *
 * The `members:{serverId}` topic says only THAT something changed. The
 * lobby then renders itself again (`router.refresh()`), so each viewer gets
 * the channels THEY may see, worked out on the server exactly like the
 * first render; client state (the open channel, a draft, the voice call)
 * stays as it is.
 *
 * Also re-rendered: a role edit (`roles-changed`) and a change to the
 * viewer's own membership (`members-changed` naming them) — either can
 * show or hide a role-restricted channel.
 *
 * The gateway replays nothing, so a change made between the page render
 * and the subscription, or while the socket was down, never arrives as an
 * event. Each time the topic goes live, the counter the render read
 * (`version`) is compared with `GET /api/servers/{id}/lobby-version`; a
 * different number renders again. Without a number (Redis was down for the
 * render) a reconnect renders again anyway.
 */

/** Waits for a burst (several channels moved at once) to settle into one render. */
const SETTLE_MS = 250;
/** …plus up to this much at random, so a big community does not render in the same instant. */
const SPREAD_MS = 750;

const STRUCTURE_EVENTS = new Set(['channels-changed', 'apps-changed', 'roles-changed']);

/** Whether a `members:{serverId}` event changes what this viewer's lobby shows. */
export function changesLobbyStructure(data: unknown, viewerUserId: string | null): boolean {
  if (!data || typeof data !== 'object') return false;
  const { type, userIds } = data as { type?: unknown; userIds?: unknown };
  if (typeof type !== 'string') return false;
  if (STRUCTURE_EVENTS.has(type)) return true;
  return (
    type === 'members-changed' &&
    viewerUserId !== null &&
    Array.isArray(userIds) &&
    userIds.includes(viewerUserId)
  );
}

export function LobbyStructureSync({
  serverId,
  currentUserId,
  version,
}: {
  serverId: string;
  currentUserId: string | null;
  /** The lobby-structure counter the page render read; null when unknown. */
  version: number | null;
}) {
  const router = useRouter();
  // Each render brings its own number; read at check time, not a reason to resubscribe.
  const versionRef = useRef(version);
  versionRef.current = version;

  useEffect(() => {
    let timer: number | null = null;
    let disposed = false;
    let liveCount = 0;
    const refresh = () => {
      if (timer !== null || disposed) return;
      timer = window.setTimeout(() => {
        timer = null;
        router.refresh();
      }, SETTLE_MS + Math.random() * SPREAD_MS);
    };
    const check = async (reconnect: boolean) => {
      const rendered = versionRef.current;
      if (rendered === null) {
        if (reconnect) refresh();
        return;
      }
      try {
        const res = await fetch(`/api/servers/${encodeURIComponent(serverId)}/lobby-version`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok) {
          if (reconnect) refresh();
          return;
        }
        const body = (await res.json()) as { version?: unknown };
        if (typeof body.version === 'number' && body.version !== versionRef.current) refresh();
      } catch {
        if (reconnect) refresh();
      }
    };
    const unsubscribe = getRealtimeClient().subscribe(
      `members:${serverId}`,
      (data) => {
        if (changesLobbyStructure(data, currentUserId)) refresh();
      },
      {
        onLive: () => {
          liveCount += 1;
          void check(liveCount > 1);
        },
      }
    );
    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
      unsubscribe();
    };
  }, [serverId, currentUserId, router]);
  return null;
}
