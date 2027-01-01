/**
 * Small emoji helpers every message needs. The emoji list itself
 * (`emoji-data.ts`) is large and loads with the picker.
 */

const ONE_EMOJI =
  /\p{RI}\p{RI}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{EMod})?(?:[\u{E0020}-\u{E007E}]+\u{E007F})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{EMod})?)*/uy;
/** Characters that are emoji only when asked (© ™ ▶): without the selector they are text. */
const SHOWN_AS_EMOJI = /^(?:\p{Emoji_Presentation}|\p{RI}|[0-9#*])|\uFE0F|\p{EMod}|\u200D|^❤/u;

const MAX_LARGE = 10;

/** A message of nothing but 1–10 emoji is shown large. */
export function isEmojiOnly(text: string): boolean {
  let at = 0;
  let count = 0;
  // Ten emoji, even joined ones with spaces between, are far shorter than this.
  if (text.length > 400) return false;
  while (at < text.length) {
    if (/\s/.test(text[at]!)) {
      at += 1;
      continue;
    }
    ONE_EMOJI.lastIndex = at;
    const match = ONE_EMOJI.exec(text);
    if (!match || !SHOWN_AS_EMOJI.test(match[0])) return false;
    count += 1;
    if (count > MAX_LARGE) return false;
    at += match[0].length;
  }
  return count > 0;
}

// ---------------------------------------------------------------------------
// Recently used — a local convenience, never sent anywhere.

const RECENT_KEY = 'lf-recent-emoji';
const MAX_RECENT = 18;
const DEFAULT_QUICK = ['👍', '❤️', '😂'];

export function recentEmoji(): string[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(raw)
      ? raw.filter((e): e is string => typeof e === 'string' && e.length > 0 && e.length <= 40).slice(0, MAX_RECENT)
      : [];
  } catch {
    return [];
  }
}

export function rememberEmoji(emoji: string): void {
  try {
    const next = [emoji, ...recentEmoji().filter((e) => e !== emoji)].slice(0, MAX_RECENT);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private mode, a full quota: nothing is remembered.
  }
}

/** Three one-click reactions: the latest ones used, then the usual suspects. */
export function quickReactions(): string[] {
  return [...new Set([...recentEmoji(), ...DEFAULT_QUICK])].slice(0, 3);
}
