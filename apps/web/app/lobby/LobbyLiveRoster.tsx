'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getRealtimeClient } from '@/lib/realtime-client';
import { useT } from '@/lib/i18n/client';
import { useHydrated } from '@/lib/use-hydrated';
import { handleEmailUnverified, requestVerificationFocus } from '@/components/email-verification/email-status-store';
import { interactionStore, useInteractionState } from '@/lib/bots/interaction-store';
import { mentionsEveryoneOrHere } from '@/lib/everyone-mention';
import { readMessageMentions } from '@/lib/mentions';
import {
  DEFAULT_NOTIFICATION_PREFS,
  loadNotificationPrefs,
  onNotificationPrefsChanged,
  playNotificationSound,
  shouldNotify,
  type NotificationPrefs,
} from '@/lib/notification-prefs';
import { isInVoiceRoom } from '@/lib/voice-connection';
import {
  applyChatPollUpdate,
  asChatPollUpdate,
  catchUpChatPoll,
  type ChatPollUpdate,
  type ChatPollView,
} from '@/lib/chat-polls';
import { isSameDay } from '@/lib/chat-time';
import { focusComposer, onEditLastRequest, setReplyTarget } from '@/lib/chat/composer-link';
import { claimDrafts } from '@/lib/chat/drafts';
import { authorKeyOf, isSameUtcDay, startsGroup, type GroupableMessage } from '@/lib/chat/grouping';
import { asReactionUpdate, asReactions, asReplyPreview } from '@/lib/chat/payload';
import { sameCounts, toggledReactions, withPublicCounts } from '@/lib/chat/reactions';
import type { ChatMessage, ReplyPreview } from '@/lib/chat/types';
import { useBlockList } from './BlockListProvider';
import { useOptionalLobbyVoice } from './LobbyVoiceProvider';
import { ChannelMessage, announcementText, mentionsViewer, type ActionRefusal, type ChannelMessageActions } from './chat/ChannelMessage';
import { ChatScroller } from './chat/ChatScroller';
import { blockedChatMessage, mutableParts, toChatMessage as describeMessage, type ApiMessage } from './chat/describe-message';
import { ChatAnnouncer, DaySeparator, NewMessagesDivider, TopPill, TranscriptStart, TypingLine } from './chat/TranscriptParts';
import { useMarkRead } from './chat/useMarkRead';
import { useTranscript } from './chat/useTranscript';
import { EphemeralAnswerRow, PendingInteractionRow } from './slash/InteractionRows';

/**
 * The live transcript of a text channel: what has been said (the server's
 * first paint, then the REST history), what arrives on the chat topic, and
 * what this member does to it. How it looks is `app/lobby/chat/*`; this
 * file keeps the data right.
 *
 * Mounted per channel (the parent keys it by channel id), only when the
 * lobby has live data; the demo lobby renders its own static list.
 */

/** What the chat topic carries besides new messages. Edits and deletes are ids only. */
type WsChatEnvelope =
  | { type: 'message'; message: ApiMessage; at?: string }
  | { type: 'message_update'; message?: { id?: unknown }; at?: string }
  | { type: 'message_delete'; id?: unknown; message?: { id?: unknown }; at?: string }
  | { type: 'poll_update'; poll?: unknown; at?: string }
  | { type: 'reaction_update'; message?: unknown; reactions?: unknown; actorId?: unknown; at?: string };

/** Go to this message. A new `nonce` is a new request, also for the same message. */
export interface JumpTarget {
  messageId: string;
  createdAt: string;
  nonce: number;
}

export interface LobbyLiveRosterData {
  serverId: string;
  channelId: string;
  channelName: string;
  currentUserId: string | null;
  voiceChannelId?: string | null;
  initialMessages: ChatMessage[];
  /** name lookup seeded by the server component from DB rows */
  knownNames: Record<string, string>;
  canManageMessages: boolean;
  /** ADD_REACTIONS here. Assumed when not given; the route decides either way. */
  canAddReactions?: boolean;
}

/** Messages per page: the first read, a reconnect's re-read and each "Load older messages". */
const PAGE_SIZE = 50;
/** The route's largest page, for walking back to one message. */
const JUMP_PAGE_SIZE = 100;
/** How far back a jump looks: with a date to stop at (a search result), and without (a reply). */
const JUMP_MAX_PAGES = 20;
const REPLY_JUMP_MAX_PAGES = 5;
const TYPING_POLL_MS = 3_000;
const NOTICE_MS = 5_000;

interface TimelineRow {
  key: string;
  createdAt: string;
  /** A message, or a row only this member sees (a pending command, an ephemeral answer). */
  message: ChatMessage | null;
  node: ReactNode;
}

/** Merge two oldest-first lists into one (stable: `a` first for equal times). */
function mergeByTime(a: TimelineRow[], b: TimelineRow[]): TimelineRow[] {
  if (b.length === 0) return a;
  const out: TimelineRow[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const left = a[i];
    const right = b[j];
    if (left && (!right || Date.parse(left.createdAt) <= Date.parse(right.createdAt))) {
      out.push(left);
      i += 1;
    } else if (right) {
      out.push(right);
      j += 1;
    }
  }
  return out;
}

export function LobbyLiveRoster({
  data,
  jumpTo = null,
  onJumpHandled,
}: {
  data: LobbyLiveRosterData;
  jumpTo?: JumpTarget | null;
  /** The jump is under way; the parent forgets it, or reopening the channel would repeat it. */
  onJumpHandled?: () => void;
}) {
  const t = useT();
  const hydrated = useHydrated();
  const { serverId, channelId, channelName, currentUserId } = data;
  // Before the composer, rendered after this, reads its draft.
  useState(() => claimDrafts(currentUserId));
  const channelUrl = `/api/servers/${encodeURIComponent(serverId)}/channels/${encodeURIComponent(channelId)}`;
  const messagesUrl = `${channelUrl}/messages`;

  /** Newest first, as the API answers. */
  const [messages, setMessages] = useState<ChatMessage[]>(data.initialMessages);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const patchMessage = useCallback((id: string, change: (message: ChatMessage) => ChatMessage) => {
    setMessages((current) => current.map((message) => (message.id === id ? change(message) : message)));
  }, []);

  const view = useTranscript();
  const { noteArrival, announce, reveal, setDividerId } = view;

  const nameCacheRef = useRef<Map<string, string>>(new Map(Object.entries(data.knownNames)));
  const notificationPrefsRef = useRef<NotificationPrefs>(DEFAULT_NOTIFICATION_PREFS);
  // "Suppress while in voice" (Settings → Notifications) needs to know.
  const voice = useOptionalLobbyVoice();
  const inVoiceRef = useRef(false);
  inVoiceRef.current = Boolean(voice?.activeChannelId) && isInVoiceRoom(voice?.connectionState ?? null);
  const localRows = useInteractionState();
  /** Ids that came in through the realtime feed or the local echo. */
  const liveIdsRef = useRef<Set<string>>(new Set());
  /** Messages deleted while this view was open — a late history page must not bring them back. */
  const deletedIdsRef = useRef<Set<string>>(new Set());
  /**
   * The newest `poll_update` seen per poll. A REST answer or a history page
   * can be older than the card on screen; it is brought up to this one.
   */
  const pollUpdatesRef = useRef<Map<string, ChatPollUpdate>>(new Map());
  const catchUp = useCallback(
    (poll: ChatPollView | null | undefined): ChatPollView | null => (poll ? catchUpChatPoll(poll, pollUpdatesRef.current.get(poll.id)) : null),
    []
  );

  /**
   * security-review AUTHZ-009: the viewer's block list (BlockListProvider).
   * The server render and the REST list mask a blocked author's messages;
   * the realtime feed and the local echo do the same, and a blocked author
   * never raises a desktop notification. Read through a ref so the chat
   * subscription does not restart when the list changes.
   */
  const { blockedIds } = useBlockList();
  const blockedIdsRef = useRef(blockedIds);
  /** Bumped to read the channel again (an unblock: the masked messages come back). */
  const [reloadTick, setReloadTick] = useState(0);
  useEffect(() => {
    const before = blockedIdsRef.current;
    blockedIdsRef.current = blockedIds;
    // Someone unblocked: their placeholders turn back into messages, which
    // only the server can give back.
    if ([...before].some((id) => !blockedIds.has(id))) setReloadTick((tick) => tick + 1);
    // Someone blocked while the view is open (or a list that loaded after
    // the first live message): their messages on screen are masked too.
    if (blockedIds.size === 0) return;
    setMessages((prev) => {
      let changed = false;
      const next = prev.map((message) => {
        if (message.blocked || !message.authorId || !blockedIds.has(message.authorId)) return message;
        changed = true;
        return blockedChatMessage(message.id, message.createdAt, t);
      });
      return changed ? next : prev;
    });
  }, [blockedIds, t]);

  // Sync name cache when knownNames prop changes (parent re-render with new data).
  useEffect(() => {
    for (const [k, v] of Object.entries(data.knownNames)) nameCacheRef.current.set(k, v);
  }, [data.knownNames]);

  // Answers already in the first paint settle their pending rows.
  useEffect(() => {
    for (const message of data.initialMessages) {
      if (message.interaction) interactionStore.markAnswered(message.interaction.id);
    }
  }, [data.initialMessages]);

  useEffect(() => {
    let cancelled = false;
    void loadNotificationPrefs().then((prefs) => {
      if (!cancelled) notificationPrefsRef.current = prefs;
    });
    // Settings open over the running lobby: a change there counts at once.
    const unsubscribe = onNotificationPrefsChanged((prefs) => {
      notificationPrefsRef.current = prefs;
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  /** An API, realtime or echoed message as a row, in this viewer's language. */
  const toRow = useCallback(
    (message: ApiMessage, unknownMember?: string): ChatMessage => {
      const row = describeMessage(message, { names: nameCacheRef.current, t, unknownMember });
      // The answer to a command settles its pending row.
      if (row.interaction) interactionStore.markAnswered(row.interaction.id);
      return row.poll ? { ...row, poll: catchUp(row.poll) } : row;
    },
    [catchUp, t]
  );

  /**
   * Messages with a reaction of this viewer's on its way to the server.
   * Public counts that arrive meanwhile may or may not include it, so they
   * are left alone and the message is read again once it has settled.
   */
  const reactingRef = useRef<Map<string, { pending: number; stale: boolean }>>(new Map());
  const reactingKeysRef = useRef<Set<string>>(new Set());
  /**
   * The last live tally of each message: `at` orders it among the events
   * (docs/REALTIME.md), `heard` tells whether it came while an answer that
   * may be older was on its way.
   */
  const talliesRef = useRef<Map<string, { at: number; heard: number }>>(new Map());
  const newerTally = (messageId: string, since: number) => (talliesRef.current.get(messageId)?.heard ?? -1) >= since;

  // ---- History ----

  /**
   * Whether the channel has messages older than the ones loaded — null
   * until the first page answers. Older ones are read a page at a time (the
   * `before` cursor of the messages route).
   */
  const [hasOlder, setHasOlder] = useState<boolean | null>(null);
  const hasOlderRef = useRef(hasOlder);
  hasOlderRef.current = hasOlder;
  const [olderState, setOlderState] = useState<'idle' | 'loading' | 'error'>('idle');

  // Fetch the selected channel instead of relying only on the initial SSR
  // snapshot. This keeps channel switching useful even before a new WS event.
  useEffect(() => {
    let cancelled = false;
    async function loadMessages() {
      const asked = performance.now();
      try {
        const res = await fetch(`${messagesUrl}?limit=${PAGE_SIZE}`, { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) return;
        const body = (await res.json()) as { messages?: ApiMessage[] };
        if (cancelled || !body.messages) return;
        const history = body.messages.map((message) => toRow(message));
        const fullPage = body.messages.length >= PAGE_SIZE;
        setHasOlder((current) => current ?? fullPage);
        // A message that arrived live while the history was loading (a
        // bot's answer can come back within milliseconds) must survive it,
        // and so must what happened live meanwhile: a delete stays deleted,
        // and a poll the viewer voted on keeps their choice.
        setMessages((current) => {
          const known = new Set(history.map((m) => m.id));
          const byId = new Map(current.map((m) => [m.id, m]));
          // A live message older than the newest one in the answer, yet
          // missing from it, was deleted meanwhile (a reconnect re-read).
          const newest = history[0] ? Date.parse(history[0].createdAt) : null;
          const live = current.filter(
            (m) => liveIdsRef.current.has(m.id) && !known.has(m.id) && (newest === null || Date.parse(m.createdAt) > newest)
          );
          const merged = history
            .filter((m) => !deletedIdsRef.current.has(m.id))
            .map((m) => {
              const shown = byId.get(m.id);
              const poll =
                shown?.poll && m.poll && shown.poll.id === m.poll.id && shown.poll.version > m.poll.version ? shown.poll : m.poll;
              // A reaction on its way to the server is not in the answer yet.
              const reactions = reactingRef.current.has(m.id) || (shown && newerTally(m.id, asked)) ? shown?.reactions : m.reactions;
              return { ...m, poll, reactions };
            });
          // Older pages the viewer loaded stay (a reconnect re-reads only
          // the newest one).
          const oldestRead = history.length > 0 ? Date.parse(history[history.length - 1]!.createdAt) : null;
          const older =
            oldestRead === null || history.length < PAGE_SIZE
              ? []
              : current.filter((m) => !known.has(m.id) && !liveIdsRef.current.has(m.id) && Date.parse(m.createdAt) < oldestRead);
          return [...live, ...merged, ...older];
        });
      } catch {
        // Realtime/local echo can continue from the current snapshot.
      }
    }
    void loadMessages();
    // The gateway keeps no backlog and replays nothing: whatever was posted,
    // edited or deleted before the chat topic was live — after the read
    // above, or while the socket was down (sleep, a network change, a
    // gateway restart) — is read again once the gateway confirms the topic.
    // The topic's one wire subscription is shared with the handler below;
    // the merge keeps live rows and deletions.
    const offLive = getRealtimeClient().subscribe(`chat:${serverId}:${channelId}`, () => {}, {
      onLive: () => void loadMessages(),
    });
    return () => {
      cancelled = true;
      offLive();
    };
  }, [channelId, messagesUrl, reloadTick, serverId, toRow]);

  /** One page further back. Resolves to what is left, once the page is in `messagesRef`. */
  const loadingOlderRef = useRef<Promise<'more' | 'end' | 'error'> | null>(null);
  const loadOlder = useCallback(
    (limit = PAGE_SIZE): Promise<'more' | 'end' | 'error'> => {
      if (loadingOlderRef.current) return loadingOlderRef.current;
      const oldest = messagesRef.current[messagesRef.current.length - 1];
      if (!oldest) return Promise.resolve('end');
      setOlderState('loading');
      const run = (async () => {
        try {
          const res = await fetch(`${messagesUrl}?limit=${limit}&before=${encodeURIComponent(oldest.createdAt)}`, {
            credentials: 'same-origin',
            cache: 'no-store',
          });
          if (!res.ok) throw new Error(String(res.status));
          const body = (await res.json()) as { messages?: ApiMessage[] };
          const answer = body.messages ?? [];
          const page = answer.map((message) => toRow(message)).filter((m) => !deletedIdsRef.current.has(m.id));
          const append = (current: ChatMessage[]) => {
            const known = new Set(current.map((m) => m.id));
            return [...current, ...page.filter((m) => !known.has(m.id))];
          };
          // The next page starts where this one ended, rendered or not.
          messagesRef.current = append(messagesRef.current);
          setMessages(append);
          const more = answer.length >= limit;
          setHasOlder(more);
          setOlderState('idle');
          return more ? 'more' : 'end';
        } catch {
          setOlderState('error');
          return 'error';
        } finally {
          loadingOlderRef.current = null;
        }
      })();
      loadingOlderRef.current = run;
      return run;
    },
    [messagesUrl, toRow]
  );
  const onLoadOlder = useCallback(() => void loadOlder(), [loadOlder]);

  // ---- Going to one message (a reply's original, a search result) ----

  const [notice, setNotice] = useState<'searching' | 'notFound' | null>(null);
  const jumpSeqRef = useRef(0);
  /** Scrolled to once it is on the page. */
  const [revealId, setRevealId] = useState<string | null>(null);

  const goTo = useCallback(
    async (messageId: string, notBefore: string | null) => {
      const seq = (jumpSeqRef.current += 1);
      const loaded = () => messagesRef.current.some((message) => message.id === messageId);
      const maxPages = notBefore ? JUMP_MAX_PAGES : REPLY_JUMP_MAX_PAGES;
      const limit = notBefore ? Date.parse(notBefore) : Number.NaN;
      let failed = false;
      for (let page = 0; page < maxPages && !loaded(); page += 1) {
        const oldest = messagesRef.current[messagesRef.current.length - 1];
        // Further back than the message could be: it is not there.
        if (!oldest || Date.parse(oldest.createdAt) < limit) break;
        if (page === 0 && hasOlderRef.current === false) break;
        setNotice('searching');
        const left = await loadOlder(JUMP_PAGE_SIZE);
        // Another jump (or another channel) took over.
        if (seq !== jumpSeqRef.current) return;
        failed = left === 'error';
        if (left !== 'more') break;
      }
      if (loaded()) {
        setNotice(null);
        setRevealId(messageId);
      } else {
        // A failed page says so at the top of the list.
        setNotice(failed ? null : 'notFound');
      }
    },
    [loadOlder]
  );
  useEffect(() => () => void (jumpSeqRef.current += 1), []);

  // After the page that holds it has rendered.
  useEffect(() => {
    if (revealId && reveal(revealId)) setRevealId(null);
  }, [revealId, messages, reveal]);

  useEffect(() => {
    if (notice !== 'notFound') return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // The first page must be in before walking back from it.
  const historyReady = hasOlder !== null;
  const jumpNonce = jumpTo?.nonce ?? null;
  const jumpToRef = useRef(jumpTo);
  jumpToRef.current = jumpTo;
  const onJumpHandledRef = useRef(onJumpHandled);
  onJumpHandledRef.current = onJumpHandled;
  useEffect(() => {
    const target = jumpToRef.current;
    if (jumpNonce === null || !target || !historyReady) return;
    void goTo(target.messageId, target.createdAt);
    onJumpHandledRef.current?.();
  }, [jumpNonce, historyReady, goTo]);

  // An edit (or anything else that changed a message) arrived as an id:
  // reload that one message through the REST route — it re-checks access
  // and projects a poll for this viewer. Gone (404) means drop it.
  const refreshMessage = useCallback(
    async (messageId: string) => {
      const asked = performance.now();
      try {
        const res = await fetch(`${messagesUrl}/${encodeURIComponent(messageId)}`, { credentials: 'same-origin', cache: 'no-store' });
        if (res.status === 404) {
          setMessages((prev) => prev.filter((x) => x.id !== messageId));
          return;
        }
        if (!res.ok) return;
        const message = ((await res.json()) as { message?: ApiMessage }).message;
        if (!message) return;
        const next = toRow(message);
        patchMessage(messageId, (x) => {
          if (x.blocked) return x;
          const parts = mutableParts(message, t);
          if (reactingRef.current.has(messageId) || newerTally(messageId, asked)) delete parts.reactions;
          return { ...x, ...parts, ...(message.poll !== undefined ? { poll: next.poll } : {}) };
        });
      } catch {
        // The next history load corrects it.
      }
    },
    [messagesUrl, patchMessage, t, toRow]
  );

  // ---- Reactions ----

  const toggleReaction = useCallback(
    async (messageId: string, emoji: string): Promise<ActionRefusal | null> => {
      const key = `${messageId}:${emoji}`;
      const message = messagesRef.current.find((x) => x.id === messageId);
      if (!message || reactingKeysRef.current.has(key)) return null;
      const on = !message.reactions?.some((r) => r.emoji === emoji && r.me);
      reactingKeysRef.current.add(key);
      const entry = reactingRef.current.get(messageId) ?? { pending: 0, stale: false };
      entry.pending += 1;
      reactingRef.current.set(messageId, entry);
      const apply = (value: boolean) =>
        patchMessage(messageId, (x) => ({ ...x, reactions: toggledReactions(x.reactions ?? [], emoji, value) }));
      apply(on);
      let refusal: ActionRefusal | null = null;
      let answer: unknown;
      try {
        const res = await fetch(`${messagesUrl}/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(emoji)}`, {
          method: on ? 'PUT' : 'DELETE',
          credentials: 'same-origin',
        });
        const body = (await res.json().catch(() => ({}))) as { reactions?: unknown; code?: string; rule?: string; until?: string };
        if (res.ok) answer = body.reactions;
        else if (handleEmailUnverified(res.status, body)) requestVerificationFocus();
        else refusal = { status: res.status, detail: body };
        if (!res.ok) apply(!on);
      } catch {
        apply(!on);
        refusal = 'network';
      } finally {
        reactingKeysRef.current.delete(key);
        entry.pending -= 1;
        if (entry.pending === 0) {
          reactingRef.current.delete(messageId);
          if (entry.stale) void refreshMessage(messageId);
          else if (answer !== undefined) patchMessage(messageId, (x) => ({ ...x, reactions: asReactions(answer) }));
        }
      }
      return refusal;
    },
    [messagesUrl, patchMessage, refreshMessage]
  );

  const reactionUsers = useCallback(
    async (messageId: string, emoji: string): Promise<string[] | null> => {
      try {
        const res = await fetch(`${messagesUrl}/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(emoji)}`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok) return null;
        const body = (await res.json()) as { users?: Array<{ displayName?: unknown }> };
        return (body.users ?? []).flatMap((user) => (typeof user?.displayName === 'string' ? [user.displayName] : []));
      } catch {
        return null;
      }
    },
    [messagesUrl]
  );

  // ---- Chat WS subscribe ----
  useEffect(() => {
    const topic = `chat:${serverId}:${channelId}` as const;
    return getRealtimeClient().subscribe<WsChatEnvelope>(topic, (env) => {
      if (!env || typeof env !== 'object') return;
      if (env.type === 'message_update') {
        const id = env.message?.id;
        if (typeof id === 'string') void refreshMessage(id);
        return;
      }
      if (env.type === 'message_delete') {
        const id = typeof env.id === 'string' ? env.id : env.message?.id;
        if (typeof id !== 'string') return;
        deletedIdsRef.current.add(id);
        setMessages((prev) => prev.filter((x) => x.id !== id));
        return;
      }
      if (env.type === 'poll_update') {
        const update = asChatPollUpdate(env.poll);
        if (!update) return;
        const seen = pollUpdatesRef.current.get(update.id);
        if (!seen || seen.version <= update.version) pollUpdatesRef.current.set(update.id, update);
        patchMessage(update.messageId, (x) => (x.poll ? { ...x, poll: applyChatPollUpdate(x.poll, update) } : x));
        return;
      }
      if (env.type === 'reaction_update') {
        const update = asReactionUpdate(env);
        const shown = update && messagesRef.current.find((x) => x.id === update.messageId);
        if (!update || !shown || shown.blocked) return;
        // Two changes at once can arrive the wrong way round.
        if (update.at < (talliesRef.current.get(update.messageId)?.at ?? 0)) return;
        const reacting = reactingRef.current.get(update.messageId);
        if (reacting) {
          // Our own echo says nothing new; anybody else's is read afterwards.
          if (update.actorId !== currentUserId) reacting.stale = true;
          return;
        }
        if (update.actorId === currentUserId) {
          // This viewer, in another tab or on another device: the event
          // does not say which reaction, so read the message again.
          if (!sameCounts(shown.reactions ?? [], update.reactions)) void refreshMessage(update.messageId);
          return;
        }
        talliesRef.current.set(update.messageId, { at: update.at, heard: performance.now() });
        patchMessage(update.messageId, (x) => ({ ...x, reactions: withPublicCounts(x.reactions ?? [], update.reactions) }));
        return;
      }
      if (env.type !== 'message' || !env.message) return;
      const m = env.message;
      const own = Boolean(m.userId) && m.userId === currentUserId;
      const known = messagesRef.current.some((x) => x.id === m.id);
      liveIdsRef.current.add(m.id);
      if (m.userId && blockedIdsRef.current.has(m.userId)) {
        // AUTHZ-009: the same placeholder the server render shows — no
        // words, no poll, no author — and no notification.
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [blockedChatMessage(m.id, m.createdAt, t), ...prev]));
        return;
      }
      const row = toRow(m);
      // Newest first; the list below is rendered the other way round.
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [row, ...prev]));
      // A reply to something not on the page, from a feed that did not say what.
      if (m.replyToId && m.replyTo === undefined && !messagesRef.current.some((x) => x.id === m.replyToId)) void refreshMessage(m.id);
      if (!known) noteArrival(m.id, own);
      if (own) return;
      const text = announcementText(row.body);
      if (document.visibilityState === 'visible') {
        announce(
          text ? t('chat.announce.message', { author: row.author, text }) : t('chat.announce.image', { author: row.author })
        );
      }
      const prefs = notificationPrefsRef.current;
      // docs/PROFILES.md "Mentions": the message names this member, or
      // pings everyone; a message from before mention ids still counts by
      // its text.
      const myName = currentUserId ? nameCacheRef.current.get(currentUserId) : null;
      const mentioned =
        readMessageMentions(m.metadata).some((mention) => mention.userId === currentUserId) ||
        (Boolean(m.userId) && mentionsEveryoneOrHere(m.content)) ||
        Boolean(myName && m.content.toLocaleLowerCase().includes(`@${myName.toLocaleLowerCase()}`));
      let channelMuted = false;
      try { channelMuted = window.localStorage.getItem(`lf-channel-muted:${channelId}`) === 'true'; } catch { /* local preference */ }
      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        shouldNotify(prefs, {
          mentioned,
          inVoice: inVoiceRef.current,
          channelMuted,
          hidden: document.visibilityState !== 'visible',
        })
      ) {
        // A bot, a webhook or an app is never mistaken for a member — not
        // even in a desktop notification, which cannot show the badge.
        const titleKey = row.webhook
          ? 'lobbyMain.chat.notificationTitleWebhook'
          : row.bot
            ? 'lobbyMain.chat.notificationTitleBot'
            : row.app
              ? 'lobbyMain.chat.notificationTitleApp'
              : 'lobbyMain.chat.notificationTitle';
        new Notification(t(titleKey, { author: row.author, channel: channelName }), {
          body: prefs.showPreview && text ? text : t('lobbyMain.chat.notificationBody'),
          // The page plays the chosen sound itself (default chime, soft
          // pop, or none) instead of the system's.
          silent: true,
          tag: `lf-message:${channelId}`,
        });
        playNotificationSound(prefs.sound);
      }
    });
  }, [serverId, channelId, channelName, currentUserId, refreshMessage, patchMessage, toRow, noteArrival, announce, t]);

  // ---- Local message echo — the composer's 'lf-message-sent' after a
  // successful POST: instant feedback without depending on the WS gateway.
  useEffect(() => {
    function onMessageSent(e: Event) {
      const detail = (e as CustomEvent).detail as {
        channelId: string;
        message: ApiMessage;
        /** Set when the composer posted a poll. */
        poll?: unknown;
      };
      if (!detail || detail.channelId !== channelId) return;
      const m = detail.message;
      liveIdsRef.current.add(m.id);
      // The echo is the viewer's own post, but it goes through the same
      // block rule as the realtime feed (AUTHZ-009).
      const row =
        m.userId && blockedIdsRef.current.has(m.userId)
          ? blockedChatMessage(m.id, m.createdAt, t)
          : toRow({ ...m, ...(detail.poll !== undefined ? { poll: detail.poll } : {}) }, t('lobbyMain.chat.you'));
      setMessages((prev) =>
        prev.some((x) => x.id === m.id)
          ? // The feed was quicker, and it may not have carried the reply.
            prev.map((x) => (x.id === m.id && !x.replyTo && row.replyTo ? { ...x, replyTo: row.replyTo } : x))
          : [row, ...prev]
      );
      noteArrival(m.id, true);
    }
    window.addEventListener('lf-message-sent', onMessageSent as EventListener);
    return () => window.removeEventListener('lf-message-sent', onMessageSent as EventListener);
  }, [channelId, noteArrival, t, toRow]);

  // ---- Typing indicator poll ----
  const [typers, setTypers] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const res = await fetch(`${channelUrl}/typing`, { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) return;
        const body = (await res.json()) as { typers?: string[] };
        const next = body.typers;
        if (cancelled || !next) return;
        setTypers((current) => (current.length === next.length && current.every((name, i) => name === next[i]) ? current : next));
      } catch { /* swallow */ }
    };
    void poll();
    const id = window.setInterval(poll, TYPING_POLL_MS);
    return () => { cancelled = true; window.clearInterval(id); };
  }, [channelUrl]);

  // ---- Unread ----

  /** How many were unread when the channel was opened; null until known. */
  const [openedUnread, setOpenedUnread] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/servers/${encodeURIComponent(serverId)}/unread`, { credentials: 'same-origin', cache: 'no-store' })
      .then(async (res) => (res.ok ? ((await res.json()) as { channels?: Array<{ channelId?: unknown; unread?: unknown }> }) : null))
      .catch(() => null)
      .then((body) => {
        if (cancelled) return;
        const unread = body?.channels?.find((channel) => channel?.channelId === channelId)?.unread;
        setOpenedUnread(typeof unread === 'number' && unread > 0 ? unread : 0);
      });
    return () => { cancelled = true; };
  }, [serverId, channelId]);

  // The divider goes above the first of them, once the history is here.
  const [unreadPill, setUnreadPill] = useState(0);
  const dividerPlacedRef = useRef(false);
  useEffect(() => {
    if (dividerPlacedRef.current || !historyReady || openedUnread === null) return;
    dividerPlacedRef.current = true;
    if (openedUnread === 0) return;
    let left = openedUnread;
    let first: string | null = null;
    for (const message of messagesRef.current) {
      if (message.authorId && message.authorId === currentUserId) continue;
      first = message.id;
      left -= 1;
      if (left === 0) break;
    }
    if (!first) return;
    setDividerId(first);
    setUnreadPill(openedUnread);
  }, [historyReady, openedUnread, currentUserId, setDividerId]);

  // Say so only when the first unread message is above the fold.
  const dividerId = view.dividerId;
  useEffect(() => {
    if (unreadPill === 0 || !dividerId) return;
    const row = document.querySelector(`[data-message-id="${CSS.escape(dividerId)}"]`);
    if (!row || typeof IntersectionObserver === 'undefined') {
      setUnreadPill(0);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setUnreadPill(0);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [unreadPill, dividerId]);

  const newestId = messages[0]?.id ?? null;
  useMarkRead({ serverId, channelId, newestId, reading: view.reading, enabled: historyReady && openedUnread !== null });

  // ---- What a row can do ----

  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(
    () =>
      onEditLastRequest(channelId, () => {
        const last = messagesRef.current.find(
          (message) => message.authorId && message.authorId === currentUserId && !message.blocked && !message.poll && !message.bot
        );
        if (!last) return false;
        setEditingId(last.id);
        return true;
      }),
    [channelId, currentUserId]
  );

  const actions = useMemo<ChannelMessageActions>(
    () => ({
      jump: (id) => void goTo(id, null),
      reply: (message, author) => {
        setReplyTarget(channelId, { id: message.id, author });
        focusComposer();
      },
      startEdit: setEditingId,
      stopEdit: () => {
        setEditingId(null);
        focusComposer();
      },
      toggleReaction,
      reactionUsers,
      // Shown at once; the realtime `message_update` brings it to everyone else.
      edited: (id, body) => patchMessage(id, (x) => ({ ...x, body, editedAt: new Date().toISOString() })),
      pinned: (id, pinned) => patchMessage(id, (x) => ({ ...x, pinned })),
      deleted: (id) => {
        deletedIdsRef.current.add(id);
        setMessages((current) => current.filter((x) => x.id !== id));
        focusComposer();
      },
      pollChanged: (id, poll) => patchMessage(id, (x) => ({ ...x, poll: catchUp(poll) })),
    }),
    [catchUp, channelId, goTo, patchMessage, reactionUsers, toggleReaction]
  );

  // ---- The list ----

  /** What each reply answers, as it stands now: an edit, a delete or a block since shows. */
  const replies = useMemo(() => {
    const byId = new Map(messages.map((message) => [message.id, message]));
    const out = new Map<string, ReplyPreview>();
    for (const message of messages) {
      if (message.blocked || (!message.replyToId && !message.replyTo)) continue;
      const id = message.replyToId ?? message.replyTo!.id;
      const original = byId.get(id);
      const stored = message.replyTo ?? asReplyPreview({ id });
      if (!stored) continue;
      if (deletedIdsRef.current.has(id)) out.set(message.id, { ...stored, content: '', deleted: true });
      else if (original?.blocked || (stored.userId && blockedIds.has(stored.userId))) out.set(message.id, { ...stored, content: '', blocked: true });
      else if (original) {
        out.set(message.id, {
          id,
          userId: original.authorId,
          authorName: original.author,
          content: original.body.slice(0, 200),
          hasAttachments: (original.attachments?.length ?? 0) > 0,
        });
      } else if (message.replyTo) out.set(message.id, stored);
    }
    return out;
  }, [messages, blockedIds]);

  const resolveName = (id: string | null) => (id ? nameCacheRef.current.get(id) : undefined) ?? t('lobbyMain.chat.unknownUser');
  const invokerName = (currentUserId ? nameCacheRef.current.get(currentUserId) : undefined) ?? t('lobbyMain.chat.you');
  const inChannel = (row: { channelId: string; serverId: string | null }) =>
    row.channelId === channelId && (!row.serverId || row.serverId === serverId);

  const tabStopId = view.tabStopId && messages.some((m) => m.id === view.tabStopId) ? view.tabStopId : newestId;
  const canReact = data.canAddReactions ?? true;
  const sameDay = hydrated ? isSameDay : isSameUtcDay;

  const rows: TimelineRow[] = [];
  let previous: GroupableMessage | null = null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    const reply = replies.get(message.id) ?? null;
    const grouping: GroupableMessage = {
      authorKey: authorKeyOf(message),
      createdAt: message.createdAt,
      isReply: reply !== null,
      mentionsMe: mentionsViewer(message, currentUserId),
      hasInteraction: Boolean(message.interaction),
    };
    // A row of the viewer's own (a pending command) in between breaks the block.
    const interrupted = previous !== null && hasLocalBetween(previous.createdAt, message.createdAt);
    const groupStart = interrupted || message.id === view.dividerId || startsGroup(previous, grouping, sameDay);
    previous = grouping;
    rows.push({
      key: message.id,
      createdAt: message.createdAt,
      message,
      node: (
        <ChannelMessage
          message={message}
          groupStart={groupStart}
          reply={reply}
          invokedByName={message.interaction ? (message.interaction.invokedBy.name ?? resolveName(message.interaction.invokedBy.id)) : null}
          currentUserId={currentUserId}
          serverId={serverId}
          channelId={channelId}
          canManageMessages={data.canManageMessages}
          canReact={canReact}
          editing={editingId === message.id}
          flash={view.flashId === message.id}
          tabStop={tabStopId === message.id}
          actions={actions}
        />
      ),
    });
  }

  function hasLocalBetween(from: string, to: string): boolean {
    const after = Date.parse(from);
    const before = Date.parse(to);
    const between = (row: { channelId: string; serverId: string | null; createdAt: string }) =>
      inChannel(row) && Date.parse(row.createdAt) >= after && Date.parse(row.createdAt) < before;
    return localRows.interactions.some(between) || localRows.ephemerals.some(between);
  }

  const local: TimelineRow[] = [
    ...localRows.interactions.filter(inChannel).map((interaction) => ({
      key: `pending:${interaction.id}`,
      createdAt: interaction.createdAt,
      message: null,
      node: <PendingInteractionRow interaction={interaction} invokerName={invokerName} />,
    })),
    ...localRows.ephemerals.filter(inChannel).map((answer) => ({
      key: `ephemeral:${answer.key}`,
      createdAt: answer.createdAt,
      message: null,
      node: <EphemeralAnswerRow answer={answer} invokerName={invokerName} />,
    })),
  ].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const timeline = mergeByTime(rows, local);

  return (
    <>
      <ChatScroller
        handle={view.scroller}
        label={t('chat.list.label', { channel: channelName })}
        newestKey={timeline[timeline.length - 1]?.key ?? null}
        newBelow={view.newBelow}
        hasOlder={hasOlder === true}
        olderState={olderState}
        onLoadOlder={onLoadOlder}
        onAtBottomChange={view.onAtBottomChange}
        onRowFocus={view.setTabStopId}
        top={
          notice ? (
            <TopPill>
              <span role="status">{notice === 'searching' ? t('chat.jump.searching') : t('chat.jump.notFound')}</span>
            </TopPill>
          ) : unreadPill > 0 && dividerId ? (
            <TopPill>
              <button
                type="button"
                onClick={() => {
                  setUnreadPill(0);
                  reveal(dividerId);
                }}
                className="flex items-center gap-1.5 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <span className="material-symbols-outlined text-[18px] text-ember" aria-hidden>arrow_upward</span>
                {t('chat.scroll.unreadAbove', { count: unreadPill })}
              </button>
              <button
                type="button"
                onClick={() => setUnreadPill(0)}
                aria-label={t('chat.scroll.dismissUnread')}
                className="-mr-1.5 grid size-7 place-items-center rounded-full text-text-muted hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden>close</span>
              </button>
            </TopPill>
          ) : null
        }
      >
        {/* Not before the history said this is the start: it would flash by on every channel switch. */}
        {hasOlder !== false ? null : (
          <TranscriptStart
            icon={
              <span className="grid size-14 place-items-center rounded-full bg-surface-container text-text-primary">
                <span className="material-symbols-outlined text-[30px]" aria-hidden>tag</span>
              </span>
            }
            title={t('lobbyMain.channel.welcomeTitle', { name: channelName })}
            body={t('lobbyMain.channel.welcomeBody', { name: channelName })}
          />
        )}
        {timeline.length === 0 ? <p className="px-4 pb-4 text-[15px] text-text-muted">{hasOlder === null ? t('lobbyMain.chat.loadingOlder') : t('lobbyMain.chat.empty')}</p> : null}
        {timeline.map((item, index) => {
          const before = timeline[index - 1];
          const startsDay = !before || !sameDay(before.createdAt, item.createdAt);
          const firstNew = item.message !== null && item.message.id === view.dividerId;
          return (
            <Fragment key={item.key}>
              {startsDay ? <DaySeparator at={item.createdAt} unread={firstNew} /> : firstNew ? <NewMessagesDivider /> : null}
              {item.node}
            </Fragment>
          );
        })}
      </ChatScroller>
      <TypingLine typers={typers} />
      <ChatAnnouncer text={view.announcement} />
    </>
  );
}
