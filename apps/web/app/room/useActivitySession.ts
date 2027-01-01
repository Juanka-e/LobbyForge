'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getRealtimeClient } from '@/lib/realtime-client';
import { postActivityAction } from '@/lib/activity-action-retry';
import { activityRefusalMessage, parseActivityRefusal } from '@/lib/activity-refusal';
import { parseActivityHost, type ActivityHostState } from '@/lib/activity-host-view';
import {
  activityDueTimes,
  nextActivityCheck,
  parseTimersDueAt,
  recordCheck,
  serverClockOffset,
  type CheckHistory,
} from '@/lib/activity-next-check';
import { useT } from '@/lib/i18n/client';

/**
 * Live state for one activity session, shared by every surface that
 * shows a game: the voice room panel and the lobby's activities view.
 *
 * The transport rules here are load-bearing and were both beta-review
 * bugs, which is why they live in one place instead of being written
 * twice:
 *
 *  - A realtime subscription delivers only FUTURE events, so the
 *    initial state MUST be fetched on mount. Without it a host who had
 *    just started a game stared at an empty panel until somebody else
 *    dispatched an action.
 *  - `connect()` is asynchronous, so reading `readyState` immediately
 *    after it always sees CONNECTING and never CLOSED — the polling
 *    fallback could never engage. It is re-checked on a timer instead,
 *    and stops once the socket is open.
 *  - When several players act at once, the server can refuse some of
 *    them with a retryable 409. `dispatch` retries those itself, with the
 *    same `actionId` (see `lib/activity-action-retry.ts`), and shows an
 *    error only when every attempt failed. A lost answer (the network
 *    blinked) is retried the same way for a few seconds.
 *  - Events published while the socket was down are lost (the gateway
 *    keeps no backlog), so the state is re-read whenever the socket
 *    reconnects, the network comes back, or the tab is shown again after
 *    a while in the background (a phone may have frozen the page).
 *  - An answer can be older than what is on screen: a read started before
 *    somebody's move may come back after the live event of that move. Every
 *    answer and event carries the session's revision, and the state only
 *    ever moves forward (`isCurrent`).
 *  - Hosting moves and plugin timers fire LAZILY on the server, when
 *    somebody touches the session. The panel re-reads once at the earliest
 *    due moment (`nextActivityCheck`), counted on the server's clock.
 */

export interface ActivityDetail {
  id: string;
  pluginId: string;
  status: string;
  state: Record<string, unknown>;
  /** The host: the creator until hosting moves (the server reports the current one). */
  createdBy: string | null;
  players: Array<{ userId: string; name?: string | null; status: string; score: number }>;
  /** Where the host stands, for games played over voice; absent otherwise. */
  host?: ActivityHostState | null;
  /** When the plugin's pending timers fall due (ISO, earliest first); never what they do. */
  timersDueAt?: string[];
  /** Counts the session's changes; absent from an older server. */
  revision?: number;
}

/** A session GET body's `activity`, with `host` and `timersDueAt` read defensively. */
function toDetail(raw: ActivityDetail & { host?: unknown; timersDueAt?: unknown }): ActivityDetail {
  return { ...raw, host: parseActivityHost(raw.host), timersDueAt: parseTimersDueAt(raw.timersDueAt) };
}

const POLL_INTERVAL_MS = 5_000;
const TRANSPORT_CHECK_MS = 5_000;
const TRANSPORT_FIRST_CHECK_MS = 1_500;
/** A failed read is tried again after this long, doubled up to the second. */
const READ_RETRY_MS = 2_000;
const READ_RETRY_MAX_MS = 30_000;
/** Hidden at least this long: re-read when the tab is shown again. */
const HIDDEN_REREAD_MS = 5_000;

export function useActivitySession({
  serverId,
  sessionId,
  onEnded,
}: {
  serverId: string | null;
  sessionId: string | null;
  /** Called when the session no longer exists (ended elsewhere). */
  onEnded: () => void;
}) {
  const t = useT();
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [error, setErrorText] = useState<string | null>(null);
  // The refusal `code` behind `error`, when there is one: a surface can
  // offer the way out (`voice_required` → join the voice channel).
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const setError = useCallback((message: string | null, code: string | null = null) => {
    setErrorText(message);
    setErrorCode(code);
  }, []);
  const [busy, setBusy] = useState(false);
  // `onEnded` is usually an inline arrow; keep it out of the effect deps
  // so a parent re-render doesn't tear down the subscription.
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  // The subscription effect reads the translator without re-subscribing
  // when the language changes.
  const tRef = useRef(t);
  tRef.current = t;
  // The current subscription's re-read, for the due-time timer below.
  const refreshRef = useRef<(() => Promise<void>) | null>(null);
  // How many times the due-time timer re-read for each due time (see
  // nextActivityCheck): a time still pending after that backs off.
  const checkHistoryRef = useRef<CheckHistory | null>(null);
  // The server's clock minus this device's, from the last GET's `now`.
  const clockOffsetRef = useRef(0);
  // The highest session revision on screen, and the order of the reads.
  const shownRevisionRef = useRef<number | null>(null);
  const readsRef = useRef({ started: 0, applied: 0 });

  /** False for state older than what is on screen. */
  const isCurrent = useCallback((revision: unknown): boolean => {
    if (typeof revision !== 'number') return true;
    if (shownRevisionRef.current !== null && revision < shownRevisionRef.current) return false;
    shownRevisionRef.current = revision;
    return true;
  }, []);

  /** Show a read of the whole session; `read` is its place among the reads. */
  const applyRead = useCallback((raw: ActivityDetail & { now?: unknown }, read: number) => {
    if (read < readsRef.current.applied) return;
    readsRef.current.applied = read;
    clockOffsetRef.current = serverClockOffset(raw.now, Date.now());
    const next = toDetail(raw);
    const current = isCurrent(raw.revision);
    // Late: its players and host are still the latest known, its state is not.
    setDetail((prev) =>
      current || !prev ? next : { ...next, state: prev.state, status: prev.status, timersDueAt: prev.timersDueAt, revision: prev.revision }
    );
  }, [isCurrent]);

  /**
   * A refusal as a sentence in the reader's language (never the server's
   * English `error`). An ended session also hands the surface back to
   * whoever shows the picker, so the message is the last thing it shows.
   */
  const refuse = useCallback((status: number, code: string | null) => {
    const message = activityRefusalMessage({ status, code }, 'session');
    setError(t(message.key, message.params), code);
    if (code === 'session_ended') onEndedRef.current();
  }, [t, setError]);

  useEffect(() => {
    if (!serverId || !sessionId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let pollFallback = false;
    let unsubscribe: (() => void) | null = null;
    shownRevisionRef.current = null;

    // The live feed only says what changes next: a read that failed (a
    // deploy, a rate limit) has to be made up for, or the panel never opens.
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = READ_RETRY_MS;
    const retryLater = () => {
      if (cancelled || retryTimer) return;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void fetchOnce();
      }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, READ_RETRY_MAX_MS);
    };

    const fetchOnce = async () => {
      const read = ++readsRef.current.started;
      try {
        const res = await fetch(`/api/servers/${serverId}/activities/${sessionId}`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (res.status === 404) {
          if (!cancelled) {
            // Gone for an ordinary reason: an older refusal ("Only the
            // host can do that.") must not outlive the session.
            setError(null);
            onEndedRef.current();
          }
          return;
        }
        if (!res.ok) {
          if (!cancelled) setError(tRef.current('room.activity.error.load', { status: res.status }));
          retryLater();
          return;
        }
        const data = (await res.json()) as { activity: ActivityDetail & { now?: unknown } };
        if (!cancelled) {
          applyRead(data.activity, read);
          setError(null);
          retryDelay = READ_RETRY_MS;
        }
      } catch {
        if (!cancelled) setError(tRef.current('room.activity.error.network'));
        retryLater();
      }
    };
    refreshRef.current = fetchOnce;
    // Another session: its due times start with no re-reads behind them.
    checkHistoryRef.current = null;

    const handleEvent = (raw: unknown) => {
      if (cancelled || !raw || typeof raw !== 'object') return;
      // The gateway sends each frame with the revision of the row it projected.
      if (!isCurrent((raw as { revision?: unknown }).revision)) return;
      const event = raw as Partial<ActivityDetail> & { type?: string; host?: unknown };
      if (event.type === 'snapshot' || event.id) {
        setDetail((prev) => ({
          id: event.id ?? '',
          pluginId: event.pluginId ?? '',
          status: event.status ?? '',
          state: event.state ?? {},
          createdBy: event.createdBy ?? null,
          players: Array.isArray(event.players) ? event.players : [],
          // A snapshot without `host` keeps the last one the GET reported.
          host: 'host' in event ? parseActivityHost(event.host) : (prev?.host ?? null),
          timersDueAt: prev?.timersDueAt ?? [],
        }));
        return;
      }
      if (event.status && event.state) {
        setDetail((prev) =>
          prev ? { ...prev, status: event.status as string, state: event.state as Record<string, unknown> } : prev
        );
      }
      // Someone new acted: the event carries no identities, so re-read the
      // session for the player list (with names) the panel shows. Also
      // re-read when a change arrives WITHOUT state: the gateway sends the
      // event stateless when it could not project it for this viewer (a
      // sandboxed plugin's projection call failed), and the panel must not
      // sit on the old state until the next action.
      // `presenceChanged`: a player or the host left the voice room or came
      // back (the LiveKit webhook) — the session answer says where they stand.
      // `timersChanged`: the plugin set, cleared or fired a timer — the
      // session answer has the new due times.
      const summary = (
        raw as { publicSummary?: { rosterChanged?: unknown; presenceChanged?: unknown; timersChanged?: unknown } }
      ).publicSummary;
      if (
        summary?.rosterChanged === true ||
        summary?.presenceChanged === true ||
        summary?.timersChanged === true ||
        (event.status && !event.state)
      ) {
        void fetchOnce();
      }
    };

    void fetchOnce();

    try {
      const client = getRealtimeClient();
      client.connect();
      // Live (first, or after a reconnect): a change published before the
      // topic was live never came here — read the session again.
      unsubscribe = client.subscribe(`activity-state:${serverId}:${sessionId}` as const, handleEvent, {
        onLive: () => void fetchOnce(),
      });
    } catch {
      pollFallback = true;
    }

    // Catch up after the network or the tab was away. A socket that is
    // still open delivered everything; one that died reconnects (and
    // re-reads above) — but a dead socket can look open for up to a
    // minute, so these re-read directly too.
    let hiddenAt: number | null = null;
    const onOnline = () => void fetchOnce();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt !== null && Date.now() - hiddenAt >= HIDDEN_REREAD_MS) void fetchOnce();
      hiddenAt = null;
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);

    const ensureTransport = () => {
      if (cancelled) return;
      let open = false;
      try {
        open = !pollFallback && getRealtimeClient().readyState === WebSocket.OPEN;
      } catch {
        open = false;
      }
      if (open) {
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        return;
      }
      if (!pollTimer) pollTimer = setInterval(() => void fetchOnce(), POLL_INTERVAL_MS);
    };
    const firstCheck = setTimeout(ensureTransport, TRANSPORT_FIRST_CHECK_MS);
    const transportTimer = setInterval(ensureTransport, TRANSPORT_CHECK_MS);

    return () => {
      cancelled = true;
      if (refreshRef.current === fetchOnce) refreshRef.current = null;
      unsubscribe?.();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      if (retryTimer) clearTimeout(retryTimer);
      clearTimeout(firstCheck);
      clearInterval(transportTimer);
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [serverId, sessionId, setError, isCurrent, applyRead]);

  // Hosting moves (and a session becomes abandoned) and plugin timers fire
  // lazily, when somebody touches the session. Re-read once at the earliest
  // due moment so they happen even if nobody acts. Re-armed after every
  // read (each read gives a new `host` / `timersDueAt`); never a polling
  // loop: a due time still pending after its re-read is retried with a
  // back-off up to a minute (see nextActivityCheck).
  const host = detail?.host ?? null;
  const timersDueAt = detail?.timersDueAt;
  useEffect(() => {
    const due = { host, timersDueAt };
    const next = nextActivityCheck(due, Date.now() + clockOffsetRef.current, checkHistoryRef.current);
    if (!next) return;
    const timer = setTimeout(() => {
      checkHistoryRef.current = recordCheck(
        checkHistoryRef.current,
        activityDueTimes(due),
        Date.now() + clockOffsetRef.current
      );
      void refreshRef.current?.();
    }, next.delay);
    return () => clearTimeout(timer);
  }, [host, timersDueAt]);

  const dispatch = useCallback(
    async (action: Record<string, unknown>): Promise<boolean> => {
      if (!serverId || !sessionId) return false;
      setBusy(true);
      setError(null);
      try {
        const result = await postActivityAction(
          `/api/servers/${serverId}/activities/${sessionId}/actions`,
          // LF-002: one idempotency key per dispatch. Every automatic retry
          // of a concurrency conflict reuses it, so the action runs once.
          { actionId: crypto.randomUUID(), ...action }
        );
        if (result.kind === 'duplicate') {
          // The action was already committed by an earlier attempt; there
          // is no response replay, so re-read instead of showing an error.
          const read = ++readsRef.current.started;
          const current = await fetch(`/api/servers/${serverId}/activities/${sessionId}`, {
            credentials: 'same-origin',
            cache: 'no-store',
          });
          if (current.ok) {
            const data = (await current.json()) as { activity: ActivityDetail & { now?: unknown } };
            applyRead(data.activity, read);
          }
          return true;
        }
        if (result.kind === 'error') {
          // A conflict gets here only once every retry lost the race too.
          if (result.conflict) setError(t('room.activity.conflict'));
          else refuse(result.status, result.code);
          return false;
        }
        const data = result.data as { activity: { state: Record<string, unknown>; status: string; timersDueAt?: unknown; revision?: unknown } };
        // Somebody else's later move may be on screen already.
        if (!isCurrent(data.activity.revision)) return true;
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                state: data.activity.state,
                status: data.activity.status,
                // The action may have set or cleared a timer.
                ...('timersDueAt' in data.activity ? { timersDueAt: parseTimersDueAt(data.activity.timersDueAt) } : {}),
              }
            : prev
        );
        return true;
      } catch {
        // No answer from the server at all, for the whole retry window.
        setError(t('room.activity.error.network'));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [serverId, sessionId, t, refuse, setError, isCurrent, applyRead]
  );

  const end = useCallback(async (): Promise<boolean> => {
    if (!serverId || !sessionId) return false;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/servers/${serverId}/activities/${sessionId}/end`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const refusal = parseActivityRefusal(res.status, await res.json().catch(() => ({})));
        refuse(refusal.status, refusal.code);
        return false;
      }
      onEndedRef.current();
      return true;
    } catch {
      setError(t('room.activity.error.network'));
      return false;
    } finally {
      setBusy(false);
    }
  }, [serverId, sessionId, t, refuse, setError]);

  return { detail, error, errorCode, busy, setError, dispatch, end };
}

/**
 * The open activity in a channel, if there is one. A channel holds at
 * most one, so every viewer joins the same session rather than being
 * offered a picker that would answer 409.
 */
export async function findOpenActivity(
  serverId: string,
  channelId: string
): Promise<{ id: string; pluginId: string } | null> {
  try {
    const res = await fetch(`/api/servers/${serverId}/channels/${channelId}/activities`, {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      activities?: Array<{ id: string; pluginId: string; status: string }>;
    };
    const open = data.activities?.find((a) => a.status !== 'ended' && a.status !== 'cancelled');
    return open ? { id: open.id, pluginId: open.pluginId } : null;
  } catch {
    return null;
  }
}
