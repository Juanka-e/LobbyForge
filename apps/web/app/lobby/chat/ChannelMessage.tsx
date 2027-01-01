'use client';

import { memo, useEffect, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import { handleEmailUnverified, requestVerificationFocus } from '@/components/email-verification/email-status-store';
import { composerRefusalMessage } from '@/lib/chat-refusals';
import type { ChatPollView } from '@/lib/chat-polls';
import { chatPreviewText } from '@/lib/chat/format';
import type { ChatMessage, ReplyPreview } from '@/lib/chat/types';
import { mentionsEveryoneOrHere } from '@/lib/everyone-mention';
import { useT } from '@/lib/i18n/client';
import { AppAvatar, AppBadge } from '../AppIdentity';
import { BotAvatar, BotBadge } from '../BotIdentity';
import { ChatPollCard } from '../ChatPollCard';
import { ProfileTrigger, useProfileCard } from '../ProfileCardProvider';
import { InteractionHeader } from '../slash/InteractionRows';
import { WebhookAvatar, WebhookBadge } from '../WebhookIdentity';
import { MessageAttachments } from './MessageAttachments';
import { MessageContent, copyText } from './MessageContent';
import { MessageEditor } from './MessageEditor';
import { AUTHOR_CLASS, MessageRow } from './MessageRow';
import { MessageToolbar, type ToolbarAction } from './MessageToolbar';
import { ReactionBar } from './ReactionBar';
import { ReplyLine } from './ReplyLine';

/** What a row can ask of the transcript. One stable object, so rows stay memoised. */
export interface ChannelMessageActions {
  jump: (id: string) => void;
  reply: (message: ChatMessage, author: string) => void;
  startEdit: (id: string) => void;
  stopEdit: () => void;
  /** Resolves to why it was refused (a status and code), or null. */
  toggleReaction: (id: string, emoji: string) => Promise<ActionRefusal | null>;
  reactionUsers: (id: string, emoji: string) => Promise<string[] | null>;
  edited: (id: string, body: string) => void;
  pinned: (id: string, pinned: boolean) => void;
  deleted: (id: string) => void;
  pollChanged: (id: string, poll: ChatPollView) => void;
}

export type ActionRefusal = { status: number; detail: { code?: string; rule?: string; until?: string } } | 'network';

/** A message that names this viewer, or pings everyone (Discord's highlight). */
export function mentionsViewer(message: ChatMessage, currentUserId: string | null): boolean {
  if (!currentUserId || message.authorId === currentUserId || message.blocked) return false;
  const isMember = Boolean(message.authorId) && !message.bot && !message.webhook && !message.app;
  return (
    Boolean(message.mentions?.some((mention) => mention.userId === currentUserId)) ||
    (isMember && mentionsEveryoneOrHere(message.body))
  );
}

export const ChannelMessage = memo(function ChannelMessage({
  message,
  groupStart,
  reply,
  invokedByName,
  currentUserId,
  serverId,
  channelId,
  canManageMessages,
  canReact,
  editing,
  flash,
  tabStop,
  actions,
}: {
  message: ChatMessage;
  groupStart: boolean;
  /** The message it answers, as it stands now. */
  reply: ReplyPreview | null;
  invokedByName: string | null;
  currentUserId: string | null;
  serverId: string;
  channelId: string;
  canManageMessages: boolean;
  canReact: boolean;
  editing: boolean;
  flash: boolean;
  tabStop: boolean;
  actions: ChannelMessageActions;
}) {
  const t = useT();
  const profile = useProfileCard();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [copied, setCopied] = useState(false);
  /** Why the last action was refused — shown under the message. */
  const [actionError, setActionError] = useState<string | null>(null);

  const isOwn = Boolean(message.authorId) && message.authorId === currentUserId;
  const isMember = Boolean(message.authorId) && !message.bot && !message.webhook && !message.app;
  // docs/PROFILES.md "Live updates": a member's name as the lobby knows it
  // now (a rename shows on their old messages too).
  const seed = isMember && message.authorId ? profile?.seedFor(message.authorId) : null;
  const author = seed?.displayName ?? message.author;
  const mentioned = mentionsViewer(message, currentUserId);
  const reactions = message.reactions ?? [];
  const attachments = message.attachments ?? [];

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function refusalText(refusal: ActionRefusal): string {
    if (refusal === 'network') return t('lobbyMain.chat.actionNetwork');
    if (refusal.detail.code === 'too_many_reactions') return t('chat.reactions.tooMany');
    if (refusal.detail.code === 'author_blocked') return t('chat.reactions.authorBlocked');
    return composerRefusalMessage(t, refusal.status, refusal.detail);
  }

  /** PATCH or DELETE this message; true when it worked, the reason on screen when not. */
  async function call(method: 'PATCH' | 'DELETE', body?: unknown): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/servers/${serverId}/channels/${channelId}/messages/${message.id}`, {
        method,
        credentials: 'same-origin',
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      if (res.ok) return true;
      const detail = (await res.json().catch(() => ({}))) as { code?: string; rule?: string; until?: string };
      // EMAIL.md §4.2: an edit is a post. Point at the banner's code field.
      if (handleEmailUnverified(res.status, detail)) requestVerificationFocus();
      else setActionError(refusalText({ status: res.status, detail }));
      return false;
    } catch {
      setActionError(t('lobbyMain.chat.actionNetwork'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(text: string) {
    if (text === message.body) {
      actions.stopEdit();
      return;
    }
    // A refused edit keeps the editor open with the reason; the text is not lost.
    if (!(await call('PATCH', { content: text }))) return;
    actions.edited(message.id, text);
    actions.stopEdit();
  }

  async function react(emoji: string) {
    setActionError(null);
    const refusal = await actions.toggleReaction(message.id, emoji);
    if (refusal) setActionError(refusalText(refusal));
  }

  if (message.blocked) {
    return (
      <MessageRow
        id={message.id}
        groupStart={groupStart}
        createdAt={message.createdAt}
        timestamp={message.timestamp}
        tabStop={tabStop}
        flash={flash}
        label={t('lobbyMain.chat.blockedUser')}
        avatar={
          <span className="grid size-10 place-items-center rounded-full bg-surface-container text-text-muted">
            <span className="material-symbols-outlined text-[20px]" aria-hidden>block</span>
          </span>
        }
        header={<span className="text-[15px] font-semibold text-text-muted">{t('lobbyMain.chat.blockedUser')}</span>}
        markers={{ 'data-chat-blocked': 'true' }}
      >
        <p className="text-[15px] italic leading-[22px] text-text-muted">{message.body}</p>
      </MessageRow>
    );
  }

  const toolbarActions: ToolbarAction[] = [
    { id: 'reply', label: t('chat.toolbar.reply'), icon: 'reply', onSelect: () => actions.reply(message, author) },
  ];
  // A poll's question stays as people voted on it.
  if (isOwn && isMember && !message.poll) {
    toolbarActions.push({
      id: 'edit',
      label: t('lobbyMain.chat.edit'),
      icon: 'edit',
      onSelect: () => {
        setActionError(null);
        actions.startEdit(message.id);
      },
    });
  }
  if (canManageMessages) {
    toolbarActions.push({
      id: 'pin',
      label: message.pinned ? t('lobbyMain.chat.unpin') : t('lobbyMain.chat.pin'),
      icon: 'push_pin',
      tone: message.pinned ? 'on' : undefined,
      disabled: busy,
      onSelect: () => {
        const pinned = !message.pinned;
        void call('PATCH', { pinned }).then((ok) => ok && actions.pinned(message.id, pinned));
      },
    });
  }
  if (message.body) {
    toolbarActions.push({
      id: 'copy',
      label: copied ? t('chat.copied') : t('chat.toolbar.copy'),
      icon: copied ? 'check' : 'content_copy',
      onSelect: () =>
        void copyText(message.body).then((ok) => {
          setCopied(ok);
          if (!ok) setActionError(t('chat.copyFailed'));
        }),
    });
  }
  if (isOwn || canManageMessages) {
    toolbarActions.push({
      id: 'delete',
      label: t('lobbyMain.chat.delete'),
      icon: 'delete',
      tone: 'danger',
      disabled: busy,
      testId: 'chat-delete',
      onSelect: () => {
        setActionError(null);
        setConfirmingDelete(true);
      },
    });
  }

  const replyAuthor = reply
    ? ((reply.userId ? profile?.seedFor(reply.userId)?.displayName : null) ?? reply.authorName ?? t('lobbyMain.chat.unknownUser'))
    : '';

  return (
    <MessageRow
      id={message.id}
      groupStart={groupStart}
      createdAt={message.createdAt}
      timestamp={message.timestamp}
      tabStop={tabStop}
      flash={flash}
      mentioned={mentioned}
      toolbarHeld={picking}
      label={t('chat.row.label', { author })}
      markers={{
        'data-chat-message': true,
        'data-bot-message': message.bot ? 'true' : undefined,
        'data-webhook-message': message.webhook ? 'true' : undefined,
        'data-app-message': message.app ? 'true' : undefined,
        'data-mentions-me': mentioned ? 'true' : undefined,
      }}
      above={
        <>
          {reply ? (
            <ReplyLine
              reply={reply}
              author={replyAuthor}
              avatarUrl={reply.userId ? profile?.seedFor(reply.userId)?.avatarUrl : null}
              onJump={actions.jump}
            />
          ) : null}
          {message.bot && message.interaction ? (
            <div className="pl-14 [.lf-density-compact_&]:pl-11">
              <InteractionHeader user={invokedByName ?? t('lobbyMain.chat.unknownUser')} command={message.interaction.commandName} />
            </div>
          ) : null}
        </>
      }
      avatar={
        message.bot ? (
          <BotAvatar size="md" />
        ) : message.webhook ? (
          <WebhookAvatar />
        ) : message.app ? (
          <AppAvatar />
        ) : (
          // The name next to it is the keyboard's way to the same card.
          <ProfileTrigger
            userId={message.authorId}
            seed={{ displayName: author }}
            decorative
            className="chat-avatar block rounded-full transition-[filter] hover:brightness-90"
            testId="chat-avatar"
            markers={{ 'data-chat-avatar': true }}
          >
            <Avatar userId={message.authorId} name={author} avatarUrl={seed?.avatarUrl} locale={t.locale} size={40} />
          </ProfileTrigger>
        )
      }
      header={
        <>
          {isMember ? (
            <ProfileTrigger
              userId={message.authorId}
              seed={{ displayName: author }}
              className={`${AUTHOR_CLASS} hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary`}
              testId="chat-author"
            >
              {author}
            </ProfileTrigger>
          ) : (
            <span className={AUTHOR_CLASS}>{author}</span>
          )}
          {message.bot ? (
            <BotBadge className="self-center" />
          ) : message.webhook ? (
            <WebhookBadge className="self-center" />
          ) : message.app ? (
            <AppBadge name={author} className="self-center" />
          ) : null}
        </>
      }
      toolbar={
        editing || confirmingDelete ? null : (
          <MessageToolbar actions={toolbarActions} onReact={canReact ? (emoji) => void react(emoji) : undefined} onPickerOpenChange={setPicking} />
        )
      }
    >
      {message.pinned ? (
        <p className="flex items-center gap-1 text-xs text-text-muted">
          <span className="material-symbols-outlined text-[14px]" aria-hidden>push_pin</span>
          {t('lobbyMain.chat.pinned')}
        </p>
      ) : null}
      {editing ? (
        <MessageEditor
          initial={message.body}
          busy={busy}
          onSave={(text) => void saveEdit(text)}
          onCancel={() => {
            setActionError(null);
            actions.stopEdit();
          }}
        />
      ) : message.poll ? (
        <ChatPollCard
          poll={message.poll}
          serverId={serverId}
          channelId={channelId}
          canClose={isOwn || canManageMessages}
          onChange={(poll) => actions.pollChanged(message.id, poll)}
        />
      ) : message.body ? (
        <MessageContent text={message.body} mentions={isMember ? message.mentions : undefined} edited={Boolean(message.editedAt)} />
      ) : null}
      {attachments.length > 0 ? <MessageAttachments attachments={attachments} /> : null}
      {reactions.length > 0 ? (
        <ReactionBar
          reactions={reactions}
          canReact={canReact}
          onToggle={(emoji) => void react(emoji)}
          loadUsers={(emoji) => actions.reactionUsers(message.id, emoji)}
        />
      ) : null}
      {confirmingDelete ? (
        <div
          role="group"
          aria-label={t('lobbyMain.chat.deleteConfirm')}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setConfirmingDelete(false);
          }}
          className="my-1 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
        >
          <span className="text-text-primary">{t('lobbyMain.chat.deleteConfirm')}</span>
          <button
            type="button"
            disabled={busy}
            autoFocus
            onClick={() => void call('DELETE').then((ok) => (ok ? actions.deleted(message.id) : setConfirmingDelete(false)))}
            className="h-8 rounded-lg bg-danger px-3 text-[13px] font-semibold text-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger disabled:opacity-50"
            data-testid="chat-delete-confirm"
          >
            {t('lobbyMain.chat.delete')}
          </button>
          <button
            type="button"
            onClick={() => setConfirmingDelete(false)}
            className="h-8 rounded-lg px-3 text-[13px] font-medium text-text-secondary hover:bg-surface-container hover:text-text-primary"
          >
            {t('lobbyMain.chat.cancel')}
          </button>
        </div>
      ) : null}
      {actionError ? (
        <p role="alert" className="mt-1 text-xs text-danger">
          {actionError}
        </p>
      ) : null}
    </MessageRow>
  );
});

/** A short line for a screen reader (and nothing a spoiler hides). */
export function announcementText(body: string): string {
  return chatPreviewText(body, 300);
}
