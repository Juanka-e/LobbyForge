'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatScrollerHandle } from './ChatScroller';

/** How long a message jumped to stays lit. */
const FLASH_MS = 1600;

/**
 * What the reader has and has not seen, and where the view is: the "N new
 * messages" pill, the "New" divider, the row lit after a jump. Shared by
 * the channel and the direct message view.
 */
export function useTranscript() {
  const scroller = useRef<ChatScrollerHandle | null>(null);
  const [newBelow, setNewBelow] = useState(0);
  const [dividerId, setDividerId] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  /** At the bottom of a visible page: whatever arrives is read. */
  const [reading, setReading] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible');
  const [tabStopId, setTabStopId] = useState<string | null>(null);
  /** The divider marks messages not seen yet: the next arrival must not move it. */
  const dividerPending = useRef(false);
  const atBottom = useRef(true);
  const [announcement, setAnnouncement] = useState<{ seq: number; text: string } | null>(null);

  const refresh = useCallback(() => {
    const now = atBottom.current && document.visibilityState === 'visible';
    setReading(now);
    if (now) {
      setNewBelow(0);
      dividerPending.current = false;
    }
  }, []);

  const onAtBottomChange = useCallback(
    (next: boolean) => {
      atBottom.current = next;
      refresh();
    },
    [refresh]
  );

  useEffect(() => {
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [refresh]);

  /** A message came in live. */
  const noteArrival = useCallback((id: string, own: boolean) => {
    if (own) {
      setDividerId(null);
      dividerPending.current = false;
      setNewBelow(0);
      scroller.current?.scrollToBottom();
      return;
    }
    const visible = document.visibilityState === 'visible';
    if (atBottom.current && visible) return;
    if (!atBottom.current) setNewBelow((count) => count + 1);
    if (!dividerPending.current) {
      dividerPending.current = true;
      setDividerId(id);
    }
  }, []);

  const announce = useCallback((text: string) => {
    setAnnouncement((current) => ({ seq: (current?.seq ?? 0) + 1, text }));
  }, []);

  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => setFlashId(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashId]);

  /** Centre a loaded message and light it; false when it is not on the page. */
  const reveal = useCallback((id: string): boolean => {
    if (!scroller.current?.scrollToMessage(id)) return false;
    setTabStopId(id);
    setFlashId(id);
    return true;
  }, []);

  return {
    scroller,
    newBelow,
    dividerId,
    setDividerId,
    flashId,
    reading,
    tabStopId,
    setTabStopId,
    onAtBottomChange,
    noteArrival,
    reveal,
    announcement,
    announce,
  };
}
