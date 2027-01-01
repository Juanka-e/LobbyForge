'use client';

import { useSyncExternalStore } from 'react';

/**
 * Whether the members panel shows. Two answers, because they are two
 * things: beside the chat on a wide screen (on by default, remembered),
 * and over it on a narrow one (off until asked for, never remembered).
 */

const STORAGE_KEY = 'lf-members-panel';
/** Tailwind's `lg`: where the panel stops being an overlay. */
const WIDE_QUERY = '(min-width: 1024px)';

export interface MembersPanelState {
  docked: boolean;
  overlay: boolean;
}

const INITIAL: MembersPanelState = { docked: true, overlay: false };
let state = INITIAL;
let restored = false;
const listeners = new Set<() => void>();

function set(next: MembersPanelState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!restored) {
    restored = true;
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === 'hidden') set({ ...state, docked: false });
    } catch {
      // No storage: the default stands.
    }
  }
  return () => listeners.delete(listener);
}

function isWide(): boolean {
  return typeof window.matchMedia !== 'function' || window.matchMedia(WIDE_QUERY).matches;
}

export function toggleMembersPanel(): void {
  if (!isWide()) {
    set({ ...state, overlay: !state.overlay });
    return;
  }
  const docked = !state.docked;
  set({ docked, overlay: false });
  try {
    window.localStorage.setItem(STORAGE_KEY, docked ? 'shown' : 'hidden');
  } catch {
    // Not remembered; still applied.
  }
}

export function closeMembersOverlay(): void {
  if (state.overlay) set({ ...state, overlay: false });
}

export function useMembersPanel(): MembersPanelState {
  return useSyncExternalStore(subscribe, () => state, () => INITIAL);
}

/** Tests only: back to the first-visit state. */
export function __resetMembersPanelForTests(): void {
  state = INITIAL;
  restored = false;
  listeners.clear();
}
