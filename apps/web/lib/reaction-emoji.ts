/**
 * Which emoji may be a reaction (docs/MESSAGES.md "Reactions"): exactly one
 * Unicode emoji, as Unicode recommends it for interchange — flags, skin
 * tones and joined families included; letters, digits, text and custom
 * images not.
 *
 * Returns the form that is stored, so "❤" typed without the emoji selector
 * and "❤️" from a picker count as one reaction. Null for anything else.
 */
const ONE_EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');
const EMOJI_SELECTOR = '\uFE0F';

/** The longest recommended emoji is well under this (and the column holds 64). */
const MAX_LENGTH = 40;

export function normalizeReactionEmoji(raw: string): string | null {
  let text = raw;
  // A route segment may arrive still encoded; an emoji never holds a '%'.
  if (text.includes('%')) {
    try {
      text = decodeURIComponent(text);
    } catch {
      return null;
    }
  }
  if (!text || text.length > MAX_LENGTH) return null;
  if (ONE_EMOJI.test(text)) return text;
  const selected = `${text}${EMOJI_SELECTOR}`;
  return ONE_EMOJI.test(selected) ? selected : null;
}
