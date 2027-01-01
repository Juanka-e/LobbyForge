'use client';

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { useT } from '@/lib/i18n/client';
import { focusComposer } from '@/lib/chat/composer-link';

/**
 * The scrolling part of a transcript, channel or direct message.
 *
 * The container is a reversed column with ONE child that holds everything
 * in reading order: its scroll position counts from the bottom, so the
 * first paint (server-rendered too) starts at the newest message, a page
 * added at the top moves nothing, and the page order stays the reading
 * order for the keyboard and screen readers. New messages keep the reader
 * at the bottom only when they are there; the browser's scroll anchoring
 * holds a reader further up (done by hand where it is missing).
 */

const AT_BOTTOM_PX = 48;
/** Older messages start loading this far before the top. */
const PRELOAD_PX = 600;

export interface ChatScrollerHandle {
  scrollToBottom: () => void;
  /** Centre a message; false when it is not on the page. */
  scrollToMessage: (id: string) => boolean;
  isAtBottom: () => boolean;
}

export function ChatScroller({
  handle,
  label,
  newestKey,
  newBelow,
  hasOlder,
  olderState,
  onLoadOlder,
  onAtBottomChange,
  onRowFocus,
  top,
  children,
}: {
  handle: Ref<ChatScrollerHandle>;
  label: string;
  /** Changes when something was added at the bottom. */
  newestKey: string | null;
  /** New messages under the fold: the pill's count. */
  newBelow: number;
  hasOlder: boolean;
  olderState: 'idle' | 'loading' | 'error';
  onLoadOlder: () => void;
  onAtBottomChange: (atBottom: boolean) => void;
  /** A row took focus: it becomes the Tab stop. */
  onRowFocus?: (id: string) => void;
  /** Over the top edge, e.g. "unread since…". */
  top?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  const heightRef = useRef(0);
  const newestRef = useRef(newestKey);
  const [atBottom, setAtBottom] = useState(true);

  const report = useCallback(
    (next: boolean) => {
      if (atBottomRef.current === next) return;
      atBottomRef.current = next;
      setAtBottom(next);
      onAtBottomChange(next);
    },
    [onAtBottomChange]
  );

  const scrollToBottom = useCallback(() => {
    const element = ref.current;
    if (element) element.scrollTop = 0;
    report(true);
  }, [report]);

  useImperativeHandle(
    handle,
    () => ({
      scrollToBottom,
      scrollToMessage: (id) => {
        const row = findRow(ref.current, id);
        row?.scrollIntoView?.({ block: 'center' });
        return Boolean(row);
      },
      isAtBottom: () => atBottomRef.current,
    }),
    [scrollToBottom]
  );

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const grew = element.scrollHeight - heightRef.current;
    heightRef.current = element.scrollHeight;
    if (newestRef.current === newestKey) return;
    newestRef.current = newestKey;
    if (atBottomRef.current) element.scrollTop = 0;
    else if (grew > 0 && !(typeof CSS !== 'undefined' && CSS.supports?.('overflow-anchor', 'auto'))) element.scrollTop -= grew;
  });

  // Images and late layout: the height the next message is measured against.
  useEffect(() => {
    const content = ref.current?.firstElementChild;
    if (!content || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (ref.current) heightRef.current = ref.current.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  function onScroll() {
    const element = ref.current;
    if (!element) return;
    // `scrollTop` is 0 at the bottom and negative above it.
    const fromBottom = Math.abs(element.scrollTop);
    report(fromBottom < AT_BOTTOM_PX);
    const fromTop = element.scrollHeight - element.clientHeight - fromBottom;
    if (hasOlder && olderState === 'idle' && fromTop < PRELOAD_PX) onLoadOlder();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const row = event.target as HTMLElement;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    // Only when a message itself has focus, never a control inside it.
    if (!row.dataset?.messageId) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      scrollToBottom();
      focusComposer();
      return;
    }
    const rows = Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-message-id]') ?? []);
    const at = rows.indexOf(row);
    const next =
      event.key === 'ArrowUp' ? rows[at - 1] : event.key === 'ArrowDown' ? rows[at + 1] : event.key === 'Home' ? rows[0] : event.key === 'End' ? rows[rows.length - 1] : null;
    if (next === null) return;
    event.preventDefault();
    next?.focus();
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={ref}
        role="log"
        // New messages are announced in one short line instead (ChatAnnouncer):
        // a live log would also read out every toolbar and loaded page.
        aria-live="off"
        aria-label={label}
        aria-busy={olderState === 'loading' || undefined}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onFocus={(event) => {
          const id = (event.target as HTMLElement).closest<HTMLElement>('[data-message-id]')?.dataset.messageId;
          if (id) onRowFocus?.(id);
        }}
        data-chat-scroller
        className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overflow-x-hidden overscroll-contain"
      >
        <div className="flex flex-col pb-2 pt-6">
          {hasOlder ? (
            <div className="flex flex-col items-center gap-1 py-2">
              <button
                type="button"
                onClick={onLoadOlder}
                disabled={olderState === 'loading'}
                className="rounded-lg border border-border-strong px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
                data-testid="chat-load-older"
              >
                {olderState === 'loading' ? t('lobbyMain.chat.loadingOlder') : t('lobbyMain.chat.loadOlder')}
              </button>
              {olderState === 'error' ? (
                <p role="alert" className="text-xs text-danger">
                  {t('lobbyMain.chat.loadOlderFailed')}
                </p>
              ) : null}
            </div>
          ) : null}
          {children}
        </div>
      </div>
      {top ? <div className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center px-4">{top}</div> : null}
      {!atBottom ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-4">
          <button
            type="button"
            onClick={() => {
              scrollToBottom();
              focusComposer();
            }}
            data-testid="chat-jump-latest"
            className={`pointer-events-auto flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold shadow-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              newBelow > 0
                ? 'border-transparent bg-primary text-on-primary hover:brightness-110'
                : 'border-border-strong bg-surface-raised text-text-secondary hover:text-text-primary'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden>arrow_downward</span>
            {newBelow > 0 ? t('chat.scroll.newMessages', { count: newBelow }) : t('chat.scroll.toLatest')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function findRow(root: HTMLElement | null, id: string): HTMLElement | null {
  return Array.from(root?.querySelectorAll<HTMLElement>('[data-message-id]') ?? []).find((row) => row.dataset.messageId === id) ?? null;
}
