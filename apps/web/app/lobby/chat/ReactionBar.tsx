'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '@/lib/i18n/client';
import { MAX_DISTINCT_REACTIONS } from '@/lib/chat/reactions';
import type { MessageReaction } from '@/lib/chat/types';
import { EmojiPopover } from './EmojiPopover';

/** How many names the tooltip spells out. */
const NAMES_SHOWN = 8;
const HOVER_DELAY_MS = 250;

/** The reactions under a message: each a toggle with its count, then "add another". */
export function ReactionBar({
  reactions,
  canReact,
  onToggle,
  loadUsers,
}: {
  reactions: MessageReaction[];
  canReact: boolean;
  onToggle: (emoji: string) => void;
  /** Display names of who reacted, or null when they could not be read. */
  loadUsers: (emoji: string) => Promise<string[] | null>;
}) {
  const t = useT();
  const addRef = useRef<HTMLButtonElement | null>(null);
  const [picking, setPicking] = useState(false);
  return (
    <div data-reactions className="mb-1 mt-1 flex flex-wrap items-center gap-1" role="group" aria-label={t('chat.reactions.label')}>
      {reactions.map((reaction) => (
        <ReactionChip
          key={reaction.emoji}
          reaction={reaction}
          // Without the permission a member can still take their own back.
          disabled={!canReact && !reaction.me}
          onToggle={onToggle}
          loadUsers={loadUsers}
        />
      ))}
      {canReact && reactions.length < MAX_DISTINCT_REACTIONS ? (
        <button
          ref={addRef}
          type="button"
          onClick={() => setPicking((open) => !open)}
          aria-label={t('chat.reactions.add')}
          title={t('chat.reactions.add')}
          aria-haspopup="dialog"
          aria-expanded={picking}
          className={`grid h-7 w-8 place-items-center rounded-lg text-text-muted transition-[opacity,color,background-color] hover:bg-surface-container hover:text-text-primary focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary group-hover/message:opacity-100 [@media(hover:none)]:opacity-100 ${
            picking ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden>add_reaction</span>
        </button>
      ) : null}
      {picking ? (
        <EmojiPopover
          anchor={addRef.current}
          label={t('chat.reactions.add')}
          onPick={(emoji) => {
            if (!reactions.some((r) => r.emoji === emoji && r.me)) onToggle(emoji);
          }}
          onClose={(restoreFocus) => {
            setPicking(false);
            if (restoreFocus) addRef.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

function ReactionChip({
  reaction,
  disabled,
  onToggle,
  loadUsers,
}: {
  reaction: MessageReaction;
  disabled: boolean;
  onToggle: (emoji: string) => void;
  loadUsers: (emoji: string) => Promise<string[] | null>;
}) {
  const t = useT();
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState<string[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadRef = useRef(loadUsers);
  loadRef.current = loadUsers;
  const { emoji, count, me } = reaction;

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  // Read again when the count moved while the tooltip is open.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void loadRef.current(emoji).then((next) => {
      if (!cancelled && next) setNames(next);
    });
    return () => {
      cancelled = true;
    };
  }, [open, emoji, count, me]);

  const show = (delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(false);
  };

  const listed = names?.slice(0, NAMES_SHOWN) ?? [];
  const others = Math.max(0, count - listed.length);
  const who =
    listed.length === 0
      ? null
      : others > 0
        ? t('chat.reactions.whoMore', { names: listed.join(', '), count: others })
        : new Intl.ListFormat(t.locale, { type: 'conjunction' }).format(listed);

  return (
    <span className="relative" onMouseEnter={() => show(HOVER_DELAY_MS)} onMouseLeave={hide}>
      <button
        type="button"
        data-reaction={emoji}
        aria-pressed={me}
        aria-disabled={disabled || undefined}
        aria-label={t('chat.reactions.chip', { emoji, count })}
        aria-describedby={open && who ? tooltipId : undefined}
        onFocus={() => show(0)}
        onBlur={hide}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.stopPropagation();
            hide();
          }
        }}
        onClick={() => {
          if (!disabled) onToggle(emoji);
        }}
        className={`flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[13px] font-medium tabular-nums transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary ${
          me
            ? 'border-primary bg-primary/15 text-text-primary hover:bg-primary/25'
            : 'border-transparent bg-surface-container text-text-secondary hover:border-border-strong'
        } ${disabled ? 'cursor-default' : ''}`}
      >
        <span aria-hidden className="text-[16px] leading-none">{emoji}</span>
        <span aria-hidden>{count}</span>
      </button>
      {open && who ? (
        <span
          id={tooltipId}
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-0 z-30 mb-1.5 w-max max-w-[260px] rounded-lg border border-border-strong bg-surface-raised px-2.5 py-1.5 text-xs leading-4 text-text-primary shadow-lg"
        >
          {who}
        </span>
      ) : null}
    </span>
  );
}
