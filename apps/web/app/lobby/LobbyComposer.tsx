'use client';

import { useEffect, useId, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { useT } from '@/lib/i18n/client';
import { commandsInDisplayOrder, filterCommands, type ChannelCommand } from '@/lib/bots/command-options';
import { interactionStore } from '@/lib/bots/interaction-store';
import type { InvokedInteraction } from '@/lib/bots/client-api';
import { type MentionUser } from './MentionInput';
import { SlashCommandPicker, commandOptionId } from './slash/SlashCommandPicker';
import { SlashCommandForm, type ComposerChannel } from './slash/SlashCommandForm';
import { useChannelCommands } from './slash/useChannelCommands';
import { CreatePollDialog, type CreatedPoll } from './CreatePollDialog';
import EmailUnverifiedNotice, {
  handleEmailUnverified,
  useEmailRestriction,
} from '@/components/email-verification/EmailUnverifiedNotice';
import { contentMentions } from '@/lib/mentions';
import { composerRefusalMessage } from '@/lib/chat-refusals';
import { MESSAGE_MAX_CHARS } from '@/lib/message-limits';
import { setReplyTarget, useReplyTarget, type ReplyTarget } from '@/lib/chat/composer-link';
import { draftOwner, onMessageReturned, readDraft, returnedText, returnMessage, saveDraft, type ReturnedMessage } from '@/lib/chat/drafts';
import type { UploadItem } from '@/lib/chat/uploads';
import { AttachmentTray } from './chat/AttachmentTray';
import { COMPOSER_AREA, ComposerBox } from './chat/ComposerBox';
import { releaseUploads, useUploads } from './chat/useUploads';
import { useFileDrop } from './chat/useFileDrop';

/**
 * The lobby's message composer. Plain text and images post to the channel;
 * typing `/` at the start opens the slash command picker (BOT_API_V2 §7): a
 * combobox over the commands this member may run here, grouped by bot.
 * Picking one swaps the input for that command's option fields; running
 * it calls the invoke route and leaves a pending row ("<bot> is
 * thinking…") that only this member sees.
 *
 * What is being written belongs to its channel: switching away keeps it
 * for the session (lib/chat/drafts.ts).
 */

const SLASH_QUERY = /^\/(\S*)$/;
const TYPING_INTERVAL_MS = 3_000;

export interface LobbyComposerProps {
  channelName: string;
  serverId: string | null;
  channelId: string | null;
  live: boolean;
  members: MentionUser[];
  /** Channels the member can see — the `channel` option's choices. */
  channels?: ComposerChannel[];
  /**
   * CREATE_POLLS (+ SEND_MESSAGES) in a text or announcement channel: the
   * `+` button opens a menu with "Create poll" (docs/CHAT_POLLS.md). The
   * route enforces the same rules.
   */
  canCreatePolls?: boolean;
}

export function LobbyComposer(props: LobbyComposerProps) {
  return <ChannelComposer key={props.channelId ?? 'none'} {...props} />;
}

/** A message taken out of the composer and on its way. */
interface Outgoing {
  text: string;
  mentions: Array<[string, string]>;
  uploads: UploadItem[];
  reply: ReplyTarget | null;
  /** Whose message it is (`draftOwner`). */
  sender: string | null;
}

function ChannelComposer({ channelName, serverId, channelId, live, members, channels = [], canCreatePolls = false }: LobbyComposerProps) {
  const t = useT();
  const listboxId = useId();
  const hintId = useId();
  const [draft] = useState(() => readDraft(channelId));
  const [value, setValue] = useState(draft?.text ?? '');
  const valueRef = useRef(value);
  valueRef.current = value;
  /** Members picked from the @ list since the last post: id → the name inserted. */
  const pickedMentions = useRef(new Map<string, string>(draft?.mentions));
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [pickerDismissed, setPickerDismissed] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [command, setCommand] = useState<ChannelCommand | null>(null);
  const lastTypingRef = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [pollDialogOpen, setPollDialogOpen] = useState(false);
  const canPost = live && Boolean(serverId && channelId);
  const pollsHere = canCreatePolls && canPost;
  const channelUrl = `/api/servers/${serverId}/channels/${channelId}`;
  const uploads = useUploads(canPost ? `${channelUrl}/attachments` : null, draft?.uploads ?? []);
  const reply = useReplyTarget(channelId);

  // EMAIL.md §4.2: a restricted account reads but does not post. Only a
  // live channel asks (the demo lobby has no account behind it).
  const emailLock = useEmailRestriction({ enabled: live });

  const areaRef = useRef<HTMLDivElement | null>(null);
  const dropOverlay = useFileDrop(areaRef, canPost && !emailLock.restricted && !command, (files) => {
    uploads.add(files);
    inputRef.current?.focus();
  });

  // Kept for the session; read back when the channel is opened again.
  const mountedRef = useRef(true);
  const uploadsRef = uploads.itemsRef;
  useEffect(() => {
    mountedRef.current = true;
    const mentions = pickedMentions.current;
    return () => {
      mountedRef.current = false;
      saveDraft(channelId, { text: valueRef.current, mentions: [...mentions], uploads: uploadsRef.current });
    };
  }, [channelId, uploadsRef]);

  function onPollCreated(created: CreatedPoll) {
    window.dispatchEvent(
      new CustomEvent('lf-message-sent', {
        detail: { channelId, message: created.message, poll: created.poll },
      })
    );
    setSent(t('lobbyMain.poll.posted'));
  }

  const slashMatch = canPost && !command ? SLASH_QUERY.exec(value) : null;
  const query = slashMatch ? (slashMatch[1] ?? '') : null;
  const commandsState = useChannelCommands(serverId, channelId, query !== null);
  const pickerOpen = query !== null && focused && !pickerDismissed;
  const visible = pickerOpen ? commandsInDisplayOrder(filterCommands(commandsState.commands, query ?? '')) : [];
  // An offline bot's commands are shown greyed out; the keys skip them.
  const selectable = visible.filter((c) => c.bot.online);
  const active = selectable.find((c) => c.id === activeId) ?? selectable[0] ?? null;

  function focusInput() {
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  // Typing indicator: send a heartbeat every 3s while the user types.
  function handleTyping() {
    if (!canPost) return;
    const now = Date.now();
    if (now - lastTypingRef.current < TYPING_INTERVAL_MS) return;
    lastTypingRef.current = now;
    void fetch(`${channelUrl}/typing`, { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  }

  function onChange(next: string) {
    setValue(next);
    setPickerDismissed(false);
    setSent(null);
    if (next.trim() && !next.startsWith('/')) handleTyping();
  }

  function pick(next: ChannelCommand) {
    setCommand(next);
    setValue('');
    setError(null);
    setSent(null);
    setActiveId(null);
  }

  function cancelCommand() {
    setCommand(null);
    setPickerDismissed(false);
    focusInput();
  }

  function onInvoked(interaction: InvokedInteraction) {
    if (!command || !serverId || !channelId) return;
    interactionStore.addPending({
      id: interaction.id,
      serverId,
      channelId,
      botId: command.bot.id,
      botName: command.bot.name,
      commandName: command.name,
      expiresAt: interaction.expiresAt,
    });
    setCommand(null);
    focusInput();
  }

  function onPickerKey(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (!pickerOpen) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      setPickerDismissed(true);
      return true;
    }
    if (visible.length === 0) {
      // Enter while the list is still loading would post "/roll" as text.
      if (event.key === 'Enter' && (commandsState.status === 'loading' || commandsState.status === 'idle')) {
        event.preventDefault();
        return true;
      }
      return false;
    }
    const index = active ? selectable.indexOf(active) : -1;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = selectable[(index + step + selectable.length) % selectable.length];
      if (next) setActiveId(next.id);
      return true;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && active && !event.shiftKey) {
      event.preventDefault();
      pick(active);
      return true;
    }
    if (event.key === 'Enter' && !active) {
      // Every match belongs to an offline bot: don't post "/roll" as text.
      event.preventDefault();
      return true;
    }
    return false;
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData?.files ?? []);
    // A copied cell or paragraph brings a picture of itself along: its text wins.
    if (!canPost || files.length === 0 || event.clipboardData.getData('text/plain')) return;
    event.preventDefault();
    uploads.add(files);
  }

  // ---- Sending ----

  const trimmed = value.trim();
  const uploading = uploads.items.some((item) => item.status === 'queued' || item.status === 'uploading');
  const uploadFailed = uploads.items.some((item) => item.status === 'error');
  const canSend = (trimmed.length > 0 || uploads.items.length > 0) && trimmed.length <= MESSAGE_MAX_CHARS && !uploading && !uploadFailed;
  /** One post at a time, so they arrive in the order they were written. */
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  function send() {
    if (!trimmed && uploads.items.length === 0) return;
    if (!canPost) {
      setError(t('lobbyMain.composer.demo'));
      return;
    }
    if (trimmed.length > MESSAGE_MAX_CHARS) return setError(t('chat.limit.tooLong', { max: MESSAGE_MAX_CHARS }));
    if (uploading) return setError(t('chat.upload.wait'));
    if (uploadFailed) return setError(t('chat.upload.removeFailed'));
    // The field is free for the next message at once; a refusal puts this one back.
    const outgoing: Outgoing = { text: value, mentions: [...pickedMentions.current], uploads: uploads.take(), reply, sender: draftOwner() };
    setValue('');
    pickedMentions.current.clear();
    setReplyTarget(channelId, null);
    setError(null);
    setSent(null);
    lastTypingRef.current = 0;
    queueRef.current = queueRef.current.then(() => post(outgoing));
  }

  async function post(outgoing: Outgoing) {
    const content = outgoing.text.trim();
    // docs/PROFILES.md "Mentions": the members picked from the list whose
    // name is still in the text. The server checks them again.
    const mentions = outgoing.mentions.filter(([, label]) => contentMentions(content, label)).map(([userId]) => userId);
    const attachmentIds = outgoing.uploads.flatMap((item) => (item.attachment ? [item.attachment.id] : []));
    try {
      const res = await fetch(`${channelUrl}/messages`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          ...(mentions.length > 0 ? { mentions } : {}),
          ...(outgoing.reply ? { replyToId: outgoing.reply.id } : {}),
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
        }),
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))) as { code?: string; rule?: string; until?: string };
        // The original was deleted meanwhile: the text can still be sent, on its own.
        if (detail.code === 'invalid_reply') return putBack({ ...outgoing, reply: null }, t('chat.reply.gone'));
        if (detail.code === 'invalid_attachment') {
          const again = outgoing.uploads.map<UploadItem>((item) => ({ ...item, status: 'queued', progress: 0, attachment: undefined }));
          return putBack({ ...outgoing, uploads: again }, t('chat.upload.expired'));
        }
        // The status was stale: the composer locks now, keeping the draft.
        if (handleEmailUnverified(res.status, detail)) return putBack(outgoing, null);
        return putBack(outgoing, composerRefusalMessage(t, res.status, detail));
      }
      releaseUploads(outgoing.uploads);
      const created = (await res.json()) as { message?: { id: string } };
      if (mountedRef.current) setSent(t('lobbyMain.composer.sent'));
      if (created.message) {
        window.dispatchEvent(new CustomEvent('lf-message-sent', { detail: { channelId, message: created.message } }));
      }
    } catch {
      putBack(outgoing, t('lobbyMain.chat.actionNetwork'));
    }
  }

  /** A message that was not posted returns to the composer, above anything typed since. */
  function putBack(outgoing: Outgoing, reason: string | null) {
    returnMessage(channelId, { ...outgoing, reason }, outgoing.sender);
  }
  const takeBack = (message: ReturnedMessage) => {
    setValue((current) => returnedText(message.text, current));
    for (const [userId, label] of message.mentions) pickedMentions.current.set(userId, label);
    uploads.restore(message.uploads);
    if (message.reply) setReplyTarget(channelId, message.reply);
    setError(message.reason);
  };
  const takeBackRef = useRef(takeBack);
  takeBackRef.current = takeBack;
  useEffect(() => onMessageReturned(channelId, (message) => takeBackRef.current(message)), [channelId]);

  if (emailLock.restricted) {
    // The same footprint as the composer, so the transcript does not move.
    return (
      <div className={COMPOSER_AREA}>
        <EmailUnverifiedNotice action="message" className="min-h-[46px] rounded-xl px-4" />
      </div>
    );
  }

  if (command && serverId && channelId) {
    return (
      <SlashCommandForm
        key={command.id}
        command={command}
        serverId={serverId}
        channelId={channelId}
        members={members}
        channels={channels}
        onCancel={cancelCommand}
        onInvoked={onInvoked}
      />
    );
  }

  return (
    <div ref={areaRef} className="flex-none">
      {canPost ? (
        <span id={hintId} className="sr-only">
          {t('interactions.composer.hint')}
        </span>
      ) : null}
      <ComposerBox
        conversationKey={channelId}
        value={value}
        onChange={onChange}
        onSend={send}
        canSend={canSend}
        placeholder={t('lobbyMain.composer.placeholder', { name: channelName })}
        members={members}
        onMention={(userId, label) => pickedMentions.current.set(userId, label)}
        onPaste={onPaste}
        onPickImages={canPost ? uploads.add : undefined}
        inputRef={inputRef}
        onBeforeKeyDown={onPickerKey}
        onFocusChange={setFocused}
        error={error}
        sent={sent}
        tray={<AttachmentTray items={uploads.items} overLimit={uploads.overLimit} onRemove={uploads.remove} onRetry={uploads.retry} />}
        leading={pollsHere ? <ActionsMenu onCreatePoll={() => setPollDialogOpen(true)} /> : null}
        popup={
          pickerOpen ? (
            <SlashCommandPicker
              listboxId={listboxId}
              commands={visible}
              activeId={active?.id ?? null}
              status={commandsState.status}
              query={query ?? ''}
              onSelect={pick}
              onHover={(c) => setActiveId(c.id)}
              onRetry={commandsState.reload}
            />
          ) : null
        }
        inputProps={
          canPost
            ? {
                role: 'combobox',
                'aria-autocomplete': 'list',
                'aria-expanded': pickerOpen,
                'aria-controls': pickerOpen ? listboxId : undefined,
                'aria-activedescendant': pickerOpen && active ? commandOptionId(listboxId, active) : undefined,
                'aria-describedby': hintId,
              }
            : undefined
        }
      />
      {dropOverlay}
      {/* Outside the composer's <form>: React events bubble out of a portal
          through the component tree, and the dialog's submit must never
          reach the composer's. */}
      {pollsHere && serverId && channelId ? (
        <CreatePollDialog
          open={pollDialogOpen}
          onClose={() => {
            setPollDialogOpen(false);
            focusInput();
          }}
          serverId={serverId}
          channelId={channelId}
          channelName={channelName}
          onCreated={onPollCreated}
        />
      ) : null}
    </div>
  );
}

/** What else can be posted here: a poll, so far. */
function ActionsMenu({ onCreatePoll }: { onCreatePoll: () => void }) {
  const t = useT();
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Focus its first item when it opens; Escape or a click outside closes it.
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    function onPointer(event: MouseEvent) {
      const target = event.target as Node | null;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    }
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);

  return (
    <div className="relative flex-none">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t('lobbyMain.composer.moreActions')}
        title={t('lobbyMain.composer.moreActions')}
        data-composer-menu-button
        onClick={() => setOpen((current) => !current)}
        className="my-1.5 grid size-8 place-items-center rounded-lg text-text-secondary transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary [@media(hover:none)]:my-0.5 [@media(hover:none)]:size-10"
      >
        <span className="material-symbols-outlined text-[20px]" aria-hidden>add</span>
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={t('lobbyMain.composer.moreActions')}
          onKeyDown={(event) => {
            if (event.key === 'Escape' || event.key === 'Tab') {
              if (event.key === 'Escape') event.preventDefault();
              setOpen(false);
              buttonRef.current?.focus();
            }
          }}
          className="absolute bottom-full left-0 z-20 mb-2 min-w-48 rounded-xl border border-border-strong bg-surface-raised p-1 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onCreatePoll();
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-text-primary hover:bg-surface-container focus:bg-surface-container focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="material-symbols-outlined text-[20px] text-text-secondary" aria-hidden>ballot</span>
            {t('lobbyMain.composer.createPoll')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
