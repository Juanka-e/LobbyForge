'use client';

import { useRef, useState, type KeyboardEvent } from 'react';
import { useT } from '@/lib/i18n/client';
import { quickReactions, rememberEmoji } from '@/lib/chat/emoji';
import { EmojiPopover } from './EmojiPopover';

export interface ToolbarAction {
  id: 'reply' | 'edit' | 'pin' | 'copy' | 'delete';
  label: string;
  icon: string;
  onSelect: () => void;
  disabled?: boolean;
  tone?: 'danger' | 'on';
  testId?: string;
}

/**
 * What can be done with a message, floating over its top edge. The row
 * shows it on hover, on keyboard focus, and on a tap on touch screens.
 * Only actions the viewer may take are passed in.
 */
export function MessageToolbar({
  actions,
  onReact,
  onPickerOpenChange,
}: {
  actions: ToolbarAction[];
  /** Absent: this conversation has no reactions, or the viewer may not react. */
  onReact?: (emoji: string) => void;
  onPickerOpenChange?: (open: boolean) => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement | null>(null);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const [picking, setPicking] = useState(false);
  const [quick] = useState(quickReactions);

  function setOpen(open: boolean) {
    setPicking(open);
    onPickerOpenChange?.(open);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const buttons = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []).filter(
      (button) => button.offsetParent !== null || typeof button.checkVisibility !== 'function'
    );
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 1 : -1;
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  }

  const button =
    'size-8 place-items-center rounded-md text-text-secondary transition-colors hover:bg-surface-container-high hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary disabled:opacity-40 [@media(hover:none)]:size-10';

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={t('chat.toolbar.label')}
      onKeyDown={onKeyDown}
      // Higher on a touch screen, where it is taller and would cover the text.
      className="absolute -top-4 right-4 z-20 flex items-center rounded-lg border border-border-strong bg-surface-raised p-0.5 shadow-md [@media(hover:none)]:-top-10"
    >
      {onReact ? (
        <>
          {quick.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => {
                rememberEmoji(emoji);
                onReact(emoji);
              }}
              aria-label={t('chat.toolbar.reactWith', { emoji })}
              title={t('chat.toolbar.reactWith', { emoji })}
              className={`${button} hidden text-[18px] leading-none sm:grid`}
            >
              <span aria-hidden>{emoji}</span>
            </button>
          ))}
          <button
            ref={addRef}
            type="button"
            onClick={() => setOpen(!picking)}
            aria-label={t('chat.reactions.add')}
            title={t('chat.reactions.add')}
            aria-haspopup="dialog"
            aria-expanded={picking}
            className={`${button} grid`}
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden>add_reaction</span>
          </button>
        </>
      ) : null}
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          disabled={action.disabled}
          onClick={action.onSelect}
          aria-label={action.label}
          title={action.label}
          data-testid={action.testId}
          className={`${button} grid ${action.tone === 'danger' ? 'hover:text-danger' : action.tone === 'on' ? 'text-primary' : ''}`}
        >
          <span className="material-symbols-outlined text-[20px]" aria-hidden>{action.icon}</span>
        </button>
      ))}
      {picking && onReact ? (
        <EmojiPopover
          anchor={addRef.current}
          label={t('chat.reactions.add')}
          onPick={onReact}
          onClose={(restoreFocus) => {
            setOpen(false);
            if (restoreFocus) addRef.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}
