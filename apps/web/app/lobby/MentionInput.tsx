'use client';

import { useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type MutableRefObject, type TextareaHTMLAttributes } from 'react';
import { Avatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n/client';
import { AutoTextarea, enterAddsLine } from './chat/AutoTextarea';

/**
 * The composer's text field: grows with its text, Enter sends and
 * Shift+Enter adds a line (on a touch screen Enter adds the line and the
 * button sends), with @mention autocomplete.
 *
 * When the user types @ followed by at least one character, a list of the
 * members that match opens. Selecting one inserts @displayName into the text
 * and reports the userId and that name (`onMention`): the composer sends
 * the picks with the post, and the server stores them as the message's
 * mentions (docs/PROFILES.md "Mentions"). A member matches on their name
 * or their handle.
 */

/** Case folding for matching: the viewer's locale (Turkish İ/I), accents kept. */
function fold(text: string, locale: string): string {
  return text.normalize('NFC').toLocaleLowerCase(locale).replace(/\u0307/g, '');
}

export interface MentionUser {
  userId: string;
  displayName: string;
  /** The handle (0050), matched and shown as `@name`. */
  username?: string | null;
  roleName?: string | null;
  roleColor?: string | null;
  avatarUrl?: string | null;
}

export interface MentionInputProps {
  value: string;
  onChange: (value: string) => void;
  members: MentionUser[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** A member was picked: their id and the name inserted after `@`. */
  onMention?: (userId: string, label: string) => void;
  /**
   * Runs before the mention keys; return true when the key was handled
   * (the composer's slash command picker owns the arrows while it is open).
   */
  onBeforeKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** Keys nothing above wanted: Arrow-Up in an empty field, Escape… */
  onUnhandledKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Enter, where Enter sends. */
  onEnter?: () => void;
  /** Extra attributes for the input — e.g. the combobox role and its ARIA state. */
  inputProps?: TextareaHTMLAttributes<HTMLTextAreaElement> & { [data: `data-${string}`]: string | boolean | undefined };
  /** Receives the input element, for callers that move focus back to it. */
  inputRef?: MutableRefObject<HTMLTextAreaElement | null>;
}

export function MentionInput({
  value,
  onChange,
  members,
  placeholder,
  disabled,
  className,
  onMention,
  onBeforeKeyDown,
  onUnhandledKeyDown,
  onEnter,
  inputProps,
  inputRef: externalRef,
}: MentionInputProps) {
  const t = useT();
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  /** Where the caret goes once the value with a picked mention is in the input. */
  const pendingCaret = useRef<number | null>(null);

  // Right after the new value is committed, before the next key is read: a
  // caret placed a frame later (as it was) jumped back over what the user
  // had typed meanwhile — "@Ivy Novak and" came out as "@Ivy Novak nd…a".
  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    const input = inputRef.current;
    if (caret === null || !input) return;
    pendingCaret.current = null;
    input.focus();
    input.setSelectionRange(caret, caret);
  }, [value]);

  // Detect @mention trigger: find the last @ before the cursor and
  // check if the text after it (up to cursor) is a valid search string
  // (no spaces, length >= 1).
  function detectMention(text: string, cursorPos: number) {
    const beforeCursor = text.substring(0, cursorPos);
    const atIdx = beforeCursor.lastIndexOf('@');
    if (atIdx < 0) {
      setMentionQuery(null);
      return;
    }
    // Check @ is at start or preceded by whitespace
    if (atIdx > 0 && !/\s/.test(beforeCursor[atIdx - 1])) {
      setMentionQuery(null);
      return;
    }
    const query = beforeCursor.substring(atIdx + 1);
    // If the query contains a space, the mention attempt is over
    if (/\s/.test(query) || query.length === 0) {
      setMentionQuery(null);
      return;
    }
    setMentionQuery(fold(query, t.locale));
    setMentionIndex(0);
  }

  function handleChange(e: ChangeEvent<HTMLTextAreaElement>) {
    const newVal = e.target.value;
    onChange(newVal);
    detectMention(newVal, e.target.selectionStart ?? newVal.length);
  }

  const filtered = mentionQuery !== null
    ? members
        .filter(
          (m) =>
            fold(m.displayName, t.locale).includes(mentionQuery) ||
            Boolean(m.username && m.username.startsWith(mentionQuery))
        )
        .slice(0, 8)
    : [];

  function selectMention(user: MentionUser) {
    if (!inputRef.current) return;
    const text = inputRef.current.value;
    const cursorPos = inputRef.current.selectionStart ?? text.length;
    const beforeCursor = text.substring(0, cursorPos);
    const atIdx = beforeCursor.lastIndexOf('@');
    if (atIdx < 0) return;
    const afterCursor = text.substring(cursorPos);
    const insertion = `@${user.displayName} `;
    const newValue = text.substring(0, atIdx) + insertion + afterCursor;
    pendingCaret.current = atIdx + insertion.length;
    onChange(newValue);
    setMentionQuery(null);
    onMention?.(user.userId, user.displayName);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter and the arrows belong to an input method while it composes.
    if (e.nativeEvent.isComposing) return;
    if (onBeforeKeyDown?.(e)) return;
    if (mentionQuery !== null && filtered.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % filtered.length);
        return;
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((i) => (i - 1 + filtered.length) % filtered.length);
        return;
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const selected = filtered[Math.min(mentionIndex, filtered.length - 1)];
        if (selected) selectMention(selected);
        return;
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setMentionQuery(null);
        return;
      }
    }
    if (e.key === 'Enter' && onEnter && !e.shiftKey && !e.altKey && !enterAddsLine()) {
      e.preventDefault();
      onEnter();
      return;
    }
    onUnhandledKeyDown?.(e);
  }

  return (
    <div className="min-w-0 flex-1">
      <AutoTextarea
        {...inputProps}
        textareaRef={(el) => {
          inputRef.current = el;
          if (externalRef) externalRef.current = el;
        }}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={() => setTimeout(() => setMentionQuery(null), 150)}
        disabled={disabled}
        className={className}
        placeholder={placeholder}
      />
      {mentionQuery !== null && filtered.length > 0 ? (
        <div className="absolute bottom-full left-0 z-50 mb-2 max-h-72 w-72 max-w-full overflow-y-auto rounded-xl border border-border-strong bg-surface-raised p-1 shadow-lg">
          <div className="px-2 pb-1 pt-1.5 text-xs font-semibold text-text-muted">
            {t('lobbyMain.composer.mentionMatches', { query: mentionQuery })}
          </div>
          {/* A list of choices to screen readers too: the arrow keys move the
              selection from the input, so the options never take focus. */}
          <ul role="listbox" aria-label={t('lobbyMain.composer.mentionMatches', { query: mentionQuery })}>
            {filtered.map((user, idx) => (
              <li key={user.userId} role="none">
                <button
                  type="button"
                  role="option"
                  aria-selected={idx === mentionIndex}
                  tabIndex={-1}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectMention(user);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left ${
                    idx === mentionIndex ? 'bg-surface-container-high' : 'hover:bg-surface-container'
                  }`}
                >
                  <Avatar userId={user.userId} name={user.displayName} avatarUrl={user.avatarUrl} locale={t.locale} size={28} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-text-primary">{user.displayName}</span>
                    {user.username || user.roleName ? (
                      <span className="block truncate text-xs text-text-muted">
                        {[user.username ? `@${user.username}` : null, user.roleName].filter(Boolean).join(' · ')}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
