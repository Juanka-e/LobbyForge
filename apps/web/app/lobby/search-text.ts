/** Text helpers for the search panel. */

/**
 * `text` cut into matching and plain parts. Case is ignored per character
 * in the reader's language, so the parts always join back to `text` even
 * where lower-casing changes a string's length (Turkish İ).
 */
export function highlightParts(text: string, term: string, locale: string): Array<{ text: string; match: boolean }> {
  const fold = (value: string) => Array.from(value, (char) => char.toLocaleLowerCase(locale));
  const needle = fold(term.trim());
  if (needle.length === 0) return [{ text, match: false }];
  const chars = Array.from(text);
  const hay = fold(text);
  const parts: Array<{ text: string; match: boolean }> = [];
  let plainFrom = 0;
  let at = 0;
  while (at <= hay.length - needle.length) {
    if (needle.every((char, offset) => hay[at + offset] === char)) {
      if (at > plainFrom) parts.push({ text: chars.slice(plainFrom, at).join(''), match: false });
      parts.push({ text: chars.slice(at, at + needle.length).join(''), match: true });
      at += needle.length;
      plainFrom = at;
    } else {
      at += 1;
    }
  }
  if (plainFrom < chars.length) parts.push({ text: chars.slice(plainFrom).join(''), match: false });
  return parts;
}

/** Today: the time. This year: day and month. Older: with the year. */
export function formatRelativeStamp(iso: string, locale: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (date.toDateString() === now.toDateString()) {
    return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date);
  }
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(date);
}
