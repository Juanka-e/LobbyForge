import { clearReplyTargets, type ReplyTarget } from './composer-link';
import type { UploadItem } from './uploads';

/**
 * What was being written, per conversation, for as long as the page lives.
 * Kept in memory only: a draft in browser storage would outlive a sign-out
 * and be read by the next person on the same computer.
 */
export interface ComposerDraft {
  text: string;
  /** Members picked from the @ list: [userId, the name inserted]. */
  mentions: Array<[string, string]>;
  uploads: UploadItem[];
}

const drafts = new Map<string, ComposerDraft>();
let owner: string | null = null;

/**
 * Whose drafts these are. Signing out does not reload the page, so the next
 * account to open the lobby in this tab starts with none — and answering
 * nothing the last one had picked.
 */
export function claimDrafts(userId: string | null): void {
  if (owner !== null && owner !== userId) {
    drafts.clear();
    clearReplyTargets();
  }
  owner = userId;
}

export function readDraft(key: string | null): ComposerDraft | null {
  return key ? (drafts.get(key) ?? null) : null;
}

export function saveDraft(key: string | null, draft: ComposerDraft): void {
  if (!key) return;
  if (!draft.text && draft.uploads.length === 0) drafts.delete(key);
  else drafts.set(key, draft);
}

/** A message the server refused, on its way back to where it was written. */
export interface ReturnedMessage extends ComposerDraft {
  reply: ReplyTarget | null;
  reason: string | null;
}

const composers = new Map<string, (message: ReturnedMessage) => void>();

/** The composer of a conversation takes back what could not be posted. */
export function onMessageReturned(key: string | null, take: (message: ReturnedMessage) => void): () => void {
  if (!key) return () => {};
  composers.set(key, take);
  return () => {
    if (composers.get(key) === take) composers.delete(key);
  };
}

/** What was typed since stays, below it. */
export function returnedText(returned: string, current: string): string {
  return current.trim() ? `${returned}\n${current}` : returned;
}

/**
 * Give a message back: to the composer on screen — which may be a newer one
 * than the one that sent it, after a visit to another channel — or to the
 * draft. `sender` is `draftOwner()` at the time of sending: somebody who
 * signed in since does not get another person's words.
 */
export function returnMessage(key: string | null, message: ReturnedMessage, sender: string | null): void {
  if (!key || sender !== owner) return;
  const take = composers.get(key);
  if (take) return take(message);
  const kept = drafts.get(key);
  saveDraft(key, {
    text: returnedText(message.text, kept?.text ?? ''),
    mentions: [...message.mentions, ...(kept?.mentions ?? [])],
    uploads: [...message.uploads, ...(kept?.uploads ?? [])],
  });
}

export function draftOwner(): string | null {
  return owner;
}

export function __resetDraftsForTests(): void {
  drafts.clear();
  composers.clear();
  owner = null;
}
