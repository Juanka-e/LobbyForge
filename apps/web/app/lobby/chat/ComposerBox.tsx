'use client';

import {
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { rich } from '@/lib/i18n/rich';
import { useT } from '@/lib/i18n/client';
import { requestEditLast, setReplyTarget, useReplyTarget } from '@/lib/chat/composer-link';
import { ATTACHMENT_TYPES } from '@/lib/chat/uploads';
import { MentionInput, type MentionUser } from '../MentionInput';
import { CharacterCount } from './CharacterCount';
import { EmojiPopover } from './EmojiPopover';

/** Around every composer, its form and its lock notice: the same footprint. */
export const COMPOSER_AREA = 'flex-none bg-background px-4 pb-4';

const BUTTON =
  'my-1.5 grid size-8 flex-none place-items-center rounded-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:opacity-40 [@media(hover:none)]:my-0.5 [@media(hover:none)]:size-10';
const QUIET = 'text-text-secondary hover:bg-surface-container hover:text-text-primary';
const ICON_BUTTON = `${BUTTON} ${QUIET}`;

/**
 * The composer as a person sees it, for channels and direct messages: the
 * "replying to" bar, the images going out, the text with the emoji and
 * image buttons, and what went wrong. What a message is and where it goes
 * is its owner's business.
 */
export function ComposerBox({
  conversationKey,
  value,
  onChange,
  onSend,
  canSend,
  placeholder,
  members,
  onMention,
  onPaste,
  onPickImages,
  inputRef,
  inputProps,
  onBeforeKeyDown,
  onFocusChange,
  popup,
  leading,
  tray,
  error,
  sent,
}: {
  /** Names the conversation for replies and "edit my last message". */
  conversationKey: string | null;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  canSend: boolean;
  placeholder: string;
  members: MentionUser[];
  onMention?: (userId: string, label: string) => void;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  /** Absent: no images here. */
  onPickImages?: (files: File[]) => void;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  inputProps?: TextareaHTMLAttributes<HTMLTextAreaElement> & { [data: `data-${string}`]: string | boolean | undefined };
  onBeforeKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  onFocusChange?: (focused: boolean) => void;
  /** Opens above the box: the slash command picker. */
  popup?: ReactNode;
  /** Before the text: the + menu. */
  leading?: ReactNode;
  tray?: ReactNode;
  error?: string | null;
  /** Read out after a post. */
  sent?: string | null;
}) {
  const t = useT();
  const reply = useReplyTarget(conversationKey);
  const [picking, setPicking] = useState(false);
  const emojiRef = useRef<HTMLButtonElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const caretRef = useRef<number | null>(null);

  // Behind the emoji just put in, once the new text is in the field.
  useLayoutEffect(() => {
    if (caretRef.current === null) return;
    inputRef.current?.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = null;
  }, [value, inputRef]);

  function insertEmoji(emoji: string) {
    const field = inputRef.current;
    const from = field?.selectionStart ?? value.length;
    const to = field?.selectionEnd ?? from;
    caretRef.current = from + emoji.length;
    onChange(value.slice(0, from) + emoji + value.slice(to));
  }

  function onUnhandledKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Escape' && reply) {
      event.preventDefault();
      setReplyTarget(conversationKey, null);
    } else if (event.key === 'ArrowUp' && value === '' && !event.shiftKey && requestEditLast(conversationKey)) {
      event.preventDefault();
    }
  }

  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSend();
      }}
      className={COMPOSER_AREA}
    >
      <div
        className="relative rounded-xl border border-border-strong bg-surface-raised transition-colors focus-within:border-primary"
        onFocus={() => onFocusChange?.(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onFocusChange?.(false);
        }}
      >
        {popup}
        {reply ? (
          <div data-replying-to={reply.id} className="flex items-center gap-2 border-b border-border-subtle py-1 pl-3.5 pr-1.5 text-[13px] text-text-secondary">
            <span className="material-symbols-outlined text-[18px] text-text-muted" aria-hidden>reply</span>
            <span className="min-w-0 flex-1 truncate">
              {rich(t('chat.reply.to'), { author: <span className="font-semibold text-text-primary">{reply.author}</span> })}
            </span>
            <button
              type="button"
              onClick={() => {
                setReplyTarget(conversationKey, null);
                inputRef.current?.focus();
              }}
              aria-label={t('chat.reply.cancel')}
              title={t('chat.reply.cancel')}
              className="grid size-7 flex-none place-items-center rounded-md hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden>close</span>
            </button>
          </div>
        ) : null}
        {tray}
        <div className="flex items-end gap-0.5 px-1.5">
          {leading}
          {onPickImages ? (
            <>
              <input
                ref={fileRef}
                type="file"
                multiple
                hidden
                accept={ATTACHMENT_TYPES.join(',')}
                data-testid="chat-file-input"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  // The same file can be picked again after it was removed.
                  event.target.value = '';
                  if (files.length > 0) onPickImages(files);
                  inputRef.current?.focus();
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                aria-label={t('chat.upload.add')}
                title={t('chat.upload.add')}
                className={ICON_BUTTON}
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden>add_photo_alternate</span>
              </button>
            </>
          ) : null}
          <MentionInput
            value={value}
            onChange={onChange}
            members={members}
            onMention={onMention}
            placeholder={placeholder}
            inputRef={inputRef}
            onBeforeKeyDown={onBeforeKeyDown}
            onUnhandledKeyDown={onUnhandledKeyDown}
            onEnter={onSend}
            className="max-h-[40dvh] overflow-y-auto px-2 py-[11px]"
            inputProps={{ 'aria-label': placeholder, 'data-composer-input': true, onPaste, ...inputProps }}
          />
          <CharacterCount length={value.trim().length} className="px-1 py-3.5" />
          <button
            ref={emojiRef}
            type="button"
            onClick={() => setPicking((open) => !open)}
            aria-label={t('chat.emoji.open')}
            title={t('chat.emoji.open')}
            aria-haspopup="dialog"
            aria-expanded={picking}
            className={ICON_BUTTON}
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden>mood</span>
          </button>
          <button
            type="submit"
            disabled={!canSend}
            aria-label={t('lobbyMain.composer.send')}
            title={t('lobbyMain.composer.send')}
            className={`${BUTTON} ${canSend ? 'bg-primary text-on-primary hover:brightness-110' : QUIET}`}
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden>send</span>
          </button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="mt-1.5 px-1 text-xs text-danger" data-composer-error>
          {error}
        </p>
      ) : null}
      <p aria-live="polite" className="sr-only">
        {sent}
      </p>
      {picking ? (
        <EmojiPopover
          anchor={emojiRef.current}
          label={t('chat.emoji.open')}
          onPick={insertEmoji}
          onClose={(restoreFocus) => {
            setPicking(false);
            if (restoreFocus) inputRef.current?.focus();
          }}
        />
      ) : null}
    </form>
  );
}
