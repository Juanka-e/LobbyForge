import { describe, expect, it } from 'vitest';
import { foldForSearch, rankJumpItems } from '../quick-switcher-rank';
import { formatRelativeStamp, highlightParts } from '../search-text';

const items = [
  { label: 'off-topic' },
  { label: 'general' },
  { label: 'Genç Oyuncular' },
  { label: 'Işık Öz', alias: 'isik' },
  { label: 'my generation' },
];
const labels = (query: string, locale = 'en') => rankJumpItems(items, query, locale).map((item) => item.label);

describe('quick switcher ranking', () => {
  it('starts-with first, then a later word, then anywhere; ties keep their order', () => {
    expect(labels('gen')).toEqual(['general', 'Genç Oyuncular', 'my generation']);
    expect(labels('top')).toEqual(['off-topic']);
    expect(labels('eral')).toEqual(['general']);
  });

  it('ignores a leading # or @, case and accents, and matches the username', () => {
    expect(labels('#GENERAL')).toEqual(['general']);
    expect(labels('genc')).toEqual(['Genç Oyuncular']);
    expect(labels('@isik')).toEqual(['Işık Öz']);
  });

  it('dotless and dotted i match each other in Turkish', () => {
    expect(foldForSearch('Işık', 'tr')).toBe('isik');
    expect(foldForSearch('İSTANBUL', 'tr')).toBe('istanbul');
  });

  it('an empty query lists everything as given', () => {
    expect(labels('  ')).toHaveLength(items.length);
  });
});

describe('search highlighting', () => {
  it('marks every match and always joins back to the text', () => {
    const text = 'İstanbul ve istanbul, ISTANBUL';
    for (const term of ['istanbul', 'a', '.*', '', 'yok']) {
      expect(highlightParts(text, term, 'tr').map((part) => part.text).join('')).toBe(text);
    }
    expect(highlightParts(text, 'istanbul', 'tr').filter((part) => part.match).map((part) => part.text)).toEqual(['İstanbul', 'istanbul']);
  });
});

describe('search stamps', () => {
  const now = new Date(2027, 0, 5, 12, 0);
  it('today shows the time, another year shows the year', () => {
    expect(formatRelativeStamp(new Date(2027, 0, 5, 9, 30).toISOString(), 'en-GB', now)).toBe('09:30');
    expect(formatRelativeStamp(new Date(2026, 10, 2, 9, 30).toISOString(), 'en-GB', now)).toContain('2026');
    expect(formatRelativeStamp('nonsense', 'en', now)).toBe('');
  });
});
