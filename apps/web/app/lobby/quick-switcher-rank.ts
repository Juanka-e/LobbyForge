/**
 * Ranking for the quick switcher: a label that starts with the query, then
 * one with a word that does, then one that merely contains it. Ties keep
 * the given order (channels before people before settings).
 */

/**
 * For matching only: lower case in the reader's language, accents dropped,
 * and Turkish dotless ı read as i, so "isik" finds "Işık".
 */
export function foldForSearch(text: string, locale: string): string {
  return text
    .toLocaleLowerCase(locale)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i');
}

function score(text: string, query: string): number {
  if (!text) return 0;
  if (text.startsWith(query)) return 3;
  const at = text.indexOf(query);
  if (at < 0) return 0;
  return /[\p{L}\p{N}]/u.test(text[at - 1] ?? '') ? 1 : 2;
}

export function rankJumpItems<T extends { label: string; alias?: string | null }>(
  items: readonly T[],
  rawQuery: string,
  locale: string
): T[] {
  // "#general" and "@mira" are how people name things in chat.
  const query = foldForSearch(rawQuery.trim().replace(/^[#@]/, ''), locale);
  if (!query) return [...items];
  return items
    .map((item, index) => ({
      item,
      index,
      score: Math.max(score(foldForSearch(item.label, locale), query), score(foldForSearch(item.alias ?? '', locale), query)),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.item);
}
