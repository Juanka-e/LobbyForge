'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useT } from '@/lib/i18n/client';
import { useHydrated } from '@/lib/use-hydrated';
import { formatFullTimestamp, formatGutterTime, formatMessageTimestamp } from '@/lib/chat-time';

/**
 * One line of a transcript — channel or direct message. The first message
 * of a block carries the avatar and the name; the ones after it only their
 * text, with the time in the gutter on hover or focus.
 *
 * The row takes keyboard focus (one Tab stop for the whole transcript, see
 * ChatScroller) and its toolbar is in the page only while it is pointed
 * at, focused or tapped.
 */

/** The avatar column. Narrower under the compact density. */
const GUTTER = 'w-10 flex-none [.lf-density-compact_&]:w-8';

export interface MessageRowProps {
  id: string;
  groupStart: boolean;
  createdAt: string;
  /** What the server rendered; replaced by the reader's own clock after hydration. */
  timestamp?: string;
  /** 40px; scaled to 32px under the compact density. */
  avatar: ReactNode;
  /** The author's name and badge. */
  header: ReactNode;
  /** After the time: pinned, for one. */
  headerEnd?: ReactNode;
  /** Above the header: the message replied to, or the command answered. */
  above?: ReactNode;
  children: ReactNode;
  toolbar?: ReactNode;
  /** Keep the toolbar while something it opened is still up. */
  toolbarHeld?: boolean;
  /** Names the viewer. */
  mentioned?: boolean;
  /** Just jumped to. */
  flash?: boolean;
  /** This row is the transcript's Tab stop. */
  tabStop?: boolean;
  /** Read out when the row takes focus: who and when; the text follows. */
  label: string;
  markers?: Record<`data-${string}`, string | boolean | undefined>;
}

export function MessageRow({
  id,
  groupStart,
  createdAt,
  timestamp,
  avatar,
  header,
  headerEnd,
  above,
  children,
  toolbar,
  toolbarHeld = false,
  mentioned = false,
  flash = false,
  tabStop = false,
  label,
  markers,
}: MessageRowProps) {
  const t = useT();
  const hydrated = useHydrated();
  const contentId = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [tapped, setTapped] = useState(false);

  // A tap elsewhere puts the tapped row's toolbar away.
  useEffect(() => {
    if (!tapped) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node | null)) setTapped(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [tapped]);

  const showToolbar = Boolean(toolbar) && (hovered || focused || tapped || toolbarHeld);
  const tone = flash
    ? 'bg-primary/15'
    : mentioned
      ? 'bg-ember/10 shadow-[inset_2px_0_0_theme(colors.ember)] hover:bg-ember/15'
      : showToolbar
        ? 'bg-surface-container/40'
        : 'hover:bg-surface-container/40';

  return (
    <div
      ref={ref}
      role="article"
      tabIndex={tabStop ? 0 : -1}
      aria-label={label}
      aria-describedby={contentId}
      data-message-id={id}
      data-group-start={groupStart ? 'true' : undefined}
      {...markers}
      // A finger has no hover: its tap is handled below.
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={(event) => {
        if (isKeyboardFocus(event.target)) setFocused(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
      onClick={(event) => {
        if ((event.nativeEvent as globalThis.PointerEvent).pointerType !== 'touch') return;
        if ((event.target as HTMLElement).closest('a, button, input, textarea, label, [role="dialog"]')) return;
        setTapped((current) => !current);
      }}
      className={`group/message relative px-4 py-px outline-none transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary ${
        groupStart ? 'mt-4 [.lf-chat-compact_&]:mt-1.5 [.lf-density-compact_&]:mt-2' : ''
      } ${tone}`}
    >
      {above}
      <div className="flex gap-4 [.lf-density-compact_&]:gap-3">
        <div className={GUTTER}>
          {groupStart ? (
            <div className="origin-top-left pt-0.5 [.lf-density-compact_&]:scale-[0.8]">{avatar}</div>
          ) : (
            <time
              dateTime={createdAt}
              title={hydrated ? formatFullTimestamp(createdAt, t) : undefined}
              className="block select-none whitespace-nowrap text-right text-[11px] leading-[22px] tabular-nums text-text-muted opacity-0 group-focus-within/message:opacity-100 group-hover/message:opacity-100 group-focus/message:opacity-100"
            >
              {hydrated ? formatGutterTime(createdAt, t) : null}
            </time>
          )}
        </div>
        <div className="min-w-0 flex-1">
          {groupStart ? (
            <div className="flex min-w-0 items-baseline gap-2 leading-[22px]">
              {header}
              <time
                dateTime={createdAt}
                className="flex-none text-xs text-text-muted"
                // The exact time in the reader's time zone — after hydration, so
                // the server's (UTC) value never sticks to the attribute.
                title={hydrated ? formatFullTimestamp(createdAt, t) : undefined}
              >
                {hydrated ? formatMessageTimestamp(createdAt, t) : timestamp}
              </time>
              {headerEnd}
            </div>
          ) : null}
          <div id={contentId}>{children}</div>
        </div>
      </div>
      {showToolbar ? toolbar : null}
    </div>
  );
}

/** Focus from the keyboard (or a script), not from a mouse press. */
function isKeyboardFocus(target: EventTarget): boolean {
  try {
    return (target as Element).matches(':focus-visible');
  } catch {
    return true;
  }
}

/** The name above a block: 15px, semibold. */
export const AUTHOR_CLASS =
  'min-w-0 truncate rounded-sm text-[15px] font-semibold text-text-primary';
