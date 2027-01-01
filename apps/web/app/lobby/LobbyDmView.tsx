'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import EmailUnverifiedNotice, {
  handleEmailUnverified,
  useEmailRestriction,
} from '@/components/email-verification/EmailUnverifiedNotice';
import { formatFullTimestamp, isSameDay } from '@/lib/chat-time';
import { focusComposer, setReplyTarget, useReplyTarget, type ReplyTarget } from '@/lib/chat/composer-link';
import { claimDrafts, draftOwner, onMessageReturned, readDraft, returnedText, returnMessage, saveDraft, type ReturnedMessage } from '@/lib/chat/drafts';
import { startsGroup, type GroupableMessage } from '@/lib/chat/grouping';
import type { ReplyPreview } from '@/lib/chat/types';
import { useT } from '@/lib/i18n/client';
import { MESSAGE_MAX_CHARS } from '@/lib/message-limits';
import { getRealtimeClient } from '@/lib/realtime-client';
import { announcementText } from './chat/ChannelMessage';
import { ChatScroller } from './chat/ChatScroller';
import { COMPOSER_AREA, ComposerBox } from './chat/ComposerBox';
import { MessageContent, copyText } from './chat/MessageContent';
import { AUTHOR_CLASS, MessageRow } from './chat/MessageRow';
import { MessageToolbar, type ToolbarAction } from './chat/MessageToolbar';
import { ReplyLine } from './chat/ReplyLine';
import { ChatAnnouncer, DaySeparator, NewMessagesDivider, TopPill, TranscriptStart } from './chat/TranscriptParts';
import { useTranscript } from './chat/useTranscript';
import { useLobbyVoice, type ActiveDm } from './LobbyVoiceProvider';
import { ProfileTrigger, useProfileCard } from './ProfileCardProvider';

/**
 * A direct message, rendered in the centre column: a conversation is just
 * another thing read in the middle of the window, so it has the channel's
 * own pieces — the scroller, the rows, the composer (app/lobby/chat/*).
 *
 * The API has replies here, but no reactions, images, edits or pins.
 */

interface DmMessage {
  id: string;
  authorId: string;
  content: string;
  deletedAt: string | null;
  createdAt: string;
  replyToId?: string | null;
}

const PAGE_SIZE = 50;
const POLL_INTERVAL_MS = 10_000;
/** After a live message: the feed does not say what it answers, the list does. */
const REFRESH_AFTER_MESSAGE_MS = 1_500;
const REPLY_JUMP_MAX_PAGES = 5;
const NOTICE_MS = 5_000;

/** Mounted per conversation: the parent keys it by channel id. */
export function LobbyDmView({
  dm,
  currentUserId,
  currentDisplayName,
}: {
  dm: ActiveDm;
  currentUserId: string | null;
  /** Your own name — a transcript that labels you "You" reads oddly
      next to the other person's real name. */
  currentDisplayName: string;
}) {
  const t = useT();
  const voice = useLobbyVoice();
  const profile = useProfileCard();
  useState(() => claimDrafts(currentUserId));
  const conversationKey = `dm:${dm.channelId}`;
  const messagesUrl = `/api/dm/${encodeURIComponent(dm.channelId)}/messages`;
  /** Newest first, as the API answers. */
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasOlder, setHasOlder] = useState(false);
  const [olderState, setOlderState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [notice, setNotice] = useState<'searching' | 'notFound' | null>(null);
  const view = useTranscript();
  const { noteArrival, announce, reveal } = view;

  const myName = currentDisplayName || t('lobbyMain.chat.you');
  const nameOf = (authorId: string) => (authorId === currentUserId ? myName : dm.name);

  /** Messages that were not there before, announced and counted. */
  const noteNew = useCallback(
    (fresh: DmMessage[]) => {
      for (const message of fresh) {
        noteArrival(message.id, message.authorId === currentUserId);
        if (message.authorId !== currentUserId && document.visibilityState === 'visible') {
          announce(t('chat.announce.message', { author: dm.name, text: announcementText(message.content) }));
        }
      }
    },
    [announce, currentUserId, dm.name, noteArrival, t]
  );

  const firstLoadRef = useRef(true);
  const load = useCallback(async () => {
    try {
      const res = await fetch(`${messagesUrl}?limit=${PAGE_SIZE}`, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error(t('lobbyMain.dm.loadFailed', { status: res.status }));
      const page = ((await res.json()) as { messages?: DmMessage[] }).messages ?? [];
      const known = new Set(messagesRef.current.map((m) => m.id));
      const fresh = firstLoadRef.current ? [] : page.filter((m) => !known.has(m.id)).reverse();
      if (firstLoadRef.current) setHasOlder(page.length >= PAGE_SIZE);
      firstLoadRef.current = false;
      const inPage = new Set(page.map((m) => m.id));
      const newest = page[0] ? Date.parse(page[0].createdAt) : 0;
      const oldest = page.length > 0 ? Date.parse(page[page.length - 1]!.createdAt) : 0;
      setMessages((current) => [
        // One that arrived while this was being read.
        ...current.filter((m) => !inPage.has(m.id) && Date.parse(m.createdAt) > newest),
        ...page,
        // Older pages already loaded.
        ...current.filter((m) => !inPage.has(m.id) && Date.parse(m.createdAt) < oldest),
      ]);
      noteNew(fresh);
      setError(null);
    } catch (err) {
      setError(err instanceof TypeError ? t('lobbyMain.chat.actionNetwork') : (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [messagesUrl, noteNew, t]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const add = useCallback((message: DmMessage) => {
    setMessages((current) =>
      current.some((m) => m.id === message.id)
        ? current.map((m) => (m.id === message.id ? { ...m, replyToId: message.replyToId ?? m.replyToId } : m))
        : [message, ...current]
    );
  }, []);

  // Realtime first; the poll above is the recovery lane.
  useEffect(() => {
    let timer: number | null = null;
    let unsubscribe: (() => void) | null = null;
    try {
      const client = getRealtimeClient();
      client.connect();
      unsubscribe = client.subscribe(
        `dm:${dm.channelId}`,
        (raw: unknown) => {
          const message = raw as DmMessage;
          if (!message?.id) return;
          if (!messagesRef.current.some((m) => m.id === message.id)) noteNew([message]);
          add({ ...message, deletedAt: message.deletedAt ?? null });
          timer ??= window.setTimeout(() => {
            timer = null;
            void load();
          }, REFRESH_AFTER_MESSAGE_MS);
        },
        // Live (first, or back from a lost connection): read the
        // conversation again at once — a message sent before the topic
        // was live never came here — instead of waiting for the next poll.
        { onLive: () => void load() }
      );
    } catch {
      // WS unavailable — the poll delivers.
    }
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      unsubscribe?.();
    };
  }, [dm.channelId, add, load, noteNew]);

  // ---- Older messages, and going back to the one a reply answers ----

  const loadingOlderRef = useRef(false);
  const loadOlder = useCallback(async (): Promise<boolean> => {
    const oldest = messagesRef.current[messagesRef.current.length - 1];
    if (!oldest || loadingOlderRef.current) return false;
    loadingOlderRef.current = true;
    setOlderState('loading');
    try {
      const res = await fetch(`${messagesUrl}?limit=${PAGE_SIZE}&before=${encodeURIComponent(oldest.createdAt)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(String(res.status));
      const page = ((await res.json()) as { messages?: DmMessage[] }).messages ?? [];
      const append = (current: DmMessage[]) => {
        const known = new Set(current.map((m) => m.id));
        return [...current, ...page.filter((m) => !known.has(m.id))];
      };
      messagesRef.current = append(messagesRef.current);
      setMessages(append);
      setHasOlder(page.length >= PAGE_SIZE);
      setOlderState('idle');
      return page.length >= PAGE_SIZE;
    } catch {
      setOlderState('error');
      return false;
    } finally {
      loadingOlderRef.current = false;
    }
  }, [messagesUrl]);

  const [revealId, setRevealId] = useState<string | null>(null);
  useEffect(() => {
    if (revealId && reveal(revealId)) setRevealId(null);
  }, [revealId, messages, reveal]);
  useEffect(() => {
    if (notice !== 'notFound') return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function jump(id: string) {
    const loaded = () => messagesRef.current.some((m) => m.id === id);
    let more = hasOlder;
    for (let page = 0; page < REPLY_JUMP_MAX_PAGES && more && !loaded(); page += 1) {
      setNotice('searching');
      more = await loadOlder();
    }
    setNotice(loaded() ? null : 'notFound');
    if (loaded()) setRevealId(id);
  }

  // ---- The list ----

  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  function replyOf(message: DmMessage): ReplyPreview | null {
    if (!message.replyToId) return null;
    const original = byId.get(message.replyToId);
    if (!original) return { id: message.replyToId, userId: null, authorName: null, content: '' };
    return {
      id: original.id,
      userId: original.authorId,
      authorName: nameOf(original.authorId),
      content: original.content.slice(0, 200),
      ...(original.deletedAt ? { deleted: true } : {}),
    };
  }

  const newestId = messages[0]?.id ?? null;
  const tabStopId = view.tabStopId && byId.has(view.tabStopId) ? view.tabStopId : newestId;
  const ordered = [...messages].reverse();
  const keys = ordered.map<GroupableMessage>((m) => ({
    authorKey: m.authorId,
    createdAt: m.createdAt,
    isReply: Boolean(m.replyToId),
  }));

  return (
    <main className="relative flex min-w-0 flex-1 flex-col bg-background">
      <header className="sticky top-0 z-10 flex h-14 flex-none items-center justify-between border-b border-border-subtle bg-background pl-14 pr-2 md:pl-4">
        <div className="flex min-w-0 items-center gap-3">
          {/* The other person: a click opens their profile card. */}
          <h2 className="min-w-0 text-[15px] font-semibold text-text-primary">
            <ProfileTrigger
              userId={dm.otherUserId}
              seed={{ displayName: dm.name, avatarUrl: dm.avatarUrl }}
              className="flex min-w-0 max-w-full items-center gap-2.5 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              testId="dm-header-profile"
            >
              <Avatar userId={dm.otherUserId} name={dm.name} avatarUrl={dm.avatarUrl} locale={t.locale} size={28} />
              <span className="truncate">{dm.name}</span>
            </ProfileTrigger>
          </h2>
          <div className="hidden h-5 w-px flex-none bg-border-strong md:block" />
          <p className="hidden truncate text-[13px] text-text-secondary md:block">{t('lobbyMain.dm.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => voice.setMainViewMode('chat')}
          title={t('lobbyMain.dm.backTitle')}
          aria-label={t('lobbyMain.dm.closeLabel')}
          className="grid size-9 flex-none place-items-center rounded-lg text-text-secondary transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span className="material-symbols-outlined text-[20px]" aria-hidden>close</span>
        </button>
      </header>

      <ChatScroller
        handle={view.scroller}
        label={t('chat.list.labelDm', { name: dm.name })}
        newestKey={newestId}
        newBelow={view.newBelow}
        hasOlder={hasOlder}
        olderState={olderState}
        onLoadOlder={() => void loadOlder()}
        onAtBottomChange={view.onAtBottomChange}
        onRowFocus={view.setTabStopId}
        top={
          notice ? (
            <TopPill>
              <span role="status">{notice === 'searching' ? t('chat.jump.searching') : t('chat.jump.notFound')}</span>
            </TopPill>
          ) : null
        }
      >
        {loading ? (
          <p className="px-4 pb-4 text-[15px] text-text-muted">{t('lobbyMain.dm.loading')}</p>
        ) : !hasOlder && !(error && messages.length === 0) ? (
          <TranscriptStart
            icon={<Avatar userId={dm.otherUserId} name={dm.name} avatarUrl={dm.avatarUrl} locale={t.locale} size={56} />}
            title={dm.name}
            body={t('lobbyMain.dm.emptyBody', { name: dm.name })}
          />
        ) : null}
        {ordered.map((message, index) => {
          const previous = ordered[index - 1];
          const startsDay = !previous || !isSameDay(previous.createdAt, message.createdAt);
          const firstNew = message.id === view.dividerId;
          const mine = message.authorId === currentUserId;
          const person = mine ? currentUserId : dm.otherUserId;
          const author = nameOf(message.authorId);
          const seed = mine ? undefined : { displayName: dm.name, avatarUrl: dm.avatarUrl };
          const reply = replyOf(message);
          return (
            <Fragment key={message.id}>
              {startsDay ? <DaySeparator at={message.createdAt} unread={firstNew} /> : firstNew ? <NewMessagesDivider /> : null}
              <MessageRow
                id={message.id}
                groupStart={firstNew || startsGroup(keys[index - 1], keys[index]!)}
                createdAt={message.createdAt}
                label={t('chat.row.label', { author })}
                tabStop={message.id === tabStopId}
                flash={message.id === view.flashId}
                markers={{ 'data-chat-message': true }}
                above={
                  reply ? (
                    <ReplyLine
                      reply={reply}
                      author={reply.authorName ?? t('chat.reply.earlier')}
                      avatarUrl={reply.userId === dm.otherUserId ? dm.avatarUrl : undefined}
                      onJump={(id) => void jump(id)}
                    />
                  ) : null
                }
                avatar={
                  <ProfileTrigger userId={person} seed={seed} decorative className="block rounded-full transition-[filter] hover:brightness-90">
                    <Avatar
                      userId={person}
                      name={author}
                      avatarUrl={mine && currentUserId ? profile?.seedFor(currentUserId)?.avatarUrl : dm.avatarUrl}
                      locale={t.locale}
                      size={40}
                    />
                  </ProfileTrigger>
                }
                header={
                  <ProfileTrigger
                    userId={person}
                    seed={seed}
                    className={`${AUTHOR_CLASS} hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary`}
                  >
                    {author}
                  </ProfileTrigger>
                }
                toolbar={
                  message.deletedAt ? null : (
                    <DmToolbar
                      text={message.content}
                      onReply={() => {
                        setReplyTarget(conversationKey, { id: message.id, author });
                        focusComposer();
                      }}
                    />
                  )
                }
              >
                {message.deletedAt ? (
                  <p className="text-[15px] italic leading-[22px] text-text-muted" title={formatFullTimestamp(message.deletedAt, t)}>
                    {t('lobbyMain.dm.deleted')}
                  </p>
                ) : (
                  <MessageContent text={message.content} />
                )}
              </MessageRow>
            </Fragment>
          );
        })}
        {error ? (
          <p role="alert" className="mx-4 mt-4 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </ChatScroller>
      <ChatAnnouncer text={view.announcement} />
      <div className="h-3 flex-none" />
      <DmComposer
        conversationKey={conversationKey}
        messagesUrl={messagesUrl}
        name={dm.name}
        onSent={(message) => {
          add(message);
          noteArrival(message.id, true);
        }}
      />
    </main>
  );
}

function DmToolbar({ text, onReply }: { text: string; onReply: () => void }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const actions: ToolbarAction[] = [
    { id: 'reply', label: t('chat.toolbar.reply'), icon: 'reply', onSelect: onReply },
    {
      id: 'copy',
      label: copied ? t('chat.copied') : t('chat.toolbar.copy'),
      icon: copied ? 'check' : 'content_copy',
      onSelect: () => void copyText(text).then(setCopied),
    },
  ];
  return <MessageToolbar actions={actions} />;
}

function DmComposer({
  conversationKey,
  messagesUrl,
  name,
  onSent,
}: {
  conversationKey: string;
  messagesUrl: string;
  name: string;
  onSent: (message: DmMessage) => void;
}) {
  const t = useT();
  const [value, setValue] = useState(() => readDraft(conversationKey)?.text ?? '');
  const valueRef = useRef(value);
  valueRef.current = value;
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const reply = useReplyTarget(conversationKey);
  const mountedRef = useRef(true);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  // EMAIL.md §4.2: DMs need a verified email in `required` mode.
  const emailLock = useEmailRestriction();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      saveDraft(conversationKey, { text: valueRef.current, mentions: [], uploads: [] });
    };
  }, [conversationKey]);

  const trimmed = value.trim();

  function send() {
    if (!trimmed) return;
    if (trimmed.length > MESSAGE_MAX_CHARS) return setError(t('chat.limit.tooLong', { max: MESSAGE_MAX_CHARS }));
    setValue('');
    setReplyTarget(conversationKey, null);
    setError(null);
    setSent(null);
    const sender = draftOwner();
    queueRef.current = queueRef.current.then(() => post(value, reply, sender));
  }

  async function post(text: string, target: ReplyTarget | null, sender: string | null) {
    const putBack = (reason: string | null) => returnMessage(conversationKey, { text, mentions: [], uploads: [], reply: target, reason }, sender);
    try {
      const res = await fetch(messagesUrl, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: text.trim(), ...(target ? { replyToId: target.id } : {}) }),
      });
      if (!res.ok) {
        // The composer locks (and keeps the draft) instead of a raw error.
        if (handleEmailUnverified(res.status, await res.json().catch(() => null))) return putBack(null);
        return putBack(t('lobbyMain.dm.sendFailed', { status: res.status }));
      }
      const message = ((await res.json().catch(() => ({}))) as { message?: Omit<DmMessage, 'deletedAt'> }).message;
      if (!mountedRef.current) return;
      setSent(t('lobbyMain.composer.sent'));
      if (message?.id) onSent({ ...message, deletedAt: null, replyToId: message.replyToId ?? target?.id ?? null });
    } catch {
      putBack(t('lobbyMain.chat.actionNetwork'));
    }
  }

  const takeBack = (message: ReturnedMessage) => {
    setValue((current) => returnedText(message.text, current));
    if (message.reply) setReplyTarget(conversationKey, message.reply);
    setError(message.reason);
  };
  const takeBackRef = useRef(takeBack);
  takeBackRef.current = takeBack;
  useEffect(() => onMessageReturned(conversationKey, (message) => takeBackRef.current(message)), [conversationKey]);

  if (emailLock.restricted) {
    return (
      <div className={COMPOSER_AREA}>
        <EmailUnverifiedNotice action="dm" className="min-h-[46px] rounded-xl px-3" />
      </div>
    );
  }

  return (
    <ComposerBox
      conversationKey={conversationKey}
      value={value}
      onChange={(next) => {
        setValue(next);
        setSent(null);
      }}
      onSend={send}
      canSend={trimmed.length > 0 && trimmed.length <= MESSAGE_MAX_CHARS}
      placeholder={t('lobbyMain.dm.placeholder', { name })}
      members={[]}
      inputRef={inputRef}
      error={error}
      sent={sent}
    />
  );
}
