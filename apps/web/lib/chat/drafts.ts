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
 * account to open the lobby in this tab starts with none.
 */
export function claimDrafts(userId: string | null): void {
  if (owner !== null && owner !== userId) drafts.clear();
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

export function __resetDraftsForTests(): void {
  drafts.clear();
  owner = null;
}
