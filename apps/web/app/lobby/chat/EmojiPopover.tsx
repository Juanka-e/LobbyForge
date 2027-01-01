'use client';

import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/lib/i18n/client';

/** The picker and its emoji load the first time one opens. */
const EmojiPicker = lazy(() => import('./EmojiPicker'));

const WIDTH = 364;
const HEIGHT = 408;
const GAP = 8;

/**
 * Where the emoji picker sits: beside the button that opened it, or along
 * the bottom edge on a phone. Escape, a click outside or a pick closes it
 * (a pick with Shift held keeps it open).
 */
export function EmojiPopover({
  anchor,
  label,
  onPick,
  onClose,
}: {
  anchor: HTMLElement | null;
  label: string;
  onPick: (emoji: string) => void;
  /** `restoreFocus` is false when the close came from a click somewhere else. */
  onClose: (restoreFocus: boolean) => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | 'sheet' | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    function update() {
      if (window.innerWidth < 640 || !anchor) return setPlace('sheet');
      const rect = anchor.getBoundingClientRect();
      const above = rect.top - GAP - HEIGHT;
      const top = above >= GAP ? above : Math.min(rect.bottom + GAP, window.innerHeight - HEIGHT - GAP);
      const left = Math.max(GAP, Math.min(rect.right - WIDTH, window.innerWidth - WIDTH - GAP));
      setPlace({ left, top: Math.max(GAP, top) });
    }
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [anchor]);

  useEffect(() => {
    function onPointer(event: PointerEvent | MouseEvent) {
      const target = event.target as Node | null;
      if (ref.current?.contains(target) || anchor?.contains(target)) return;
      onCloseRef.current(false);
    }
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current(true);
    }
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [anchor]);

  if (typeof document === 'undefined' || !place) return null;
  const sheet = place === 'sheet';
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      data-emoji-popover
      // React events bubble out of a portal: the composer's form and the
      // message row must not see the picker's keys.
      onKeyDown={(event) => event.stopPropagation()}
      className={`fixed z-[80] overflow-hidden border border-border-strong bg-surface-raised shadow-2xl ${
        sheet ? 'inset-x-0 bottom-0 h-[55dvh] rounded-t-xl pb-[env(safe-area-inset-bottom)]' : 'rounded-xl'
      }`}
      style={sheet ? undefined : { left: place.left, top: place.top, width: WIDTH, height: HEIGHT }}
    >
      <Suspense fallback={<p className="p-4 text-sm text-text-muted">{t('chat.emoji.loading')}</p>}>
        <EmojiPicker
          onPick={(emoji, keepOpen) => {
            onPick(emoji);
            if (!keepOpen) onCloseRef.current(true);
          }}
        />
      </Suspense>
    </div>,
    document.body
  );
}
