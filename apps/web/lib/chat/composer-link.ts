import { useSyncExternalStore } from 'react';

/**
 * The thread between a transcript and its composer, which are siblings on
 * screen: "reply to this message" goes one way, "edit my last message"
 * (Arrow-Up in an empty composer) goes the other. Keyed by conversation —
 * a channel id, or `dm:<id>`.
 */

export interface ReplyTarget {
  id: string;
  author: string;
}

const replies = new Map<string, ReplyTarget>();
const listeners = new Set<() => void>();
const editHandlers = new Map<string, () => boolean>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setReplyTarget(key: string | null, target: ReplyTarget | null): void {
  if (!key) return;
  if (target) replies.set(key, target);
  else if (!replies.delete(key)) return;
  emit();
}

/** Another account took over this tab. */
export function clearReplyTargets(): void {
  if (replies.size === 0) return;
  replies.clear();
  emit();
}

export function useReplyTarget(key: string | null): ReplyTarget | null {
  return useSyncExternalStore(
    subscribe,
    () => (key ? (replies.get(key) ?? null) : null),
    () => null
  );
}

/** The transcript offers to open the viewer's last message for editing. */
export function onEditLastRequest(key: string, handler: () => boolean): () => void {
  editHandlers.set(key, handler);
  return () => {
    if (editHandlers.get(key) === handler) editHandlers.delete(key);
  };
}

/** True when a message was opened for editing. */
export function requestEditLast(key: string | null): boolean {
  return key ? (editHandlers.get(key)?.() ?? false) : false;
}

export function focusComposer(): void {
  document.querySelector<HTMLElement>('[data-composer-input]')?.focus();
}

export function __resetComposerLinkForTests(): void {
  replies.clear();
  editHandlers.clear();
  emit();
}
