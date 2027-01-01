import { describe, expect, it } from 'vitest';
import { relativeTime } from '../relative-time';

const NOW = Date.UTC(2027, 0, 10, 12);
const ago = (seconds: number) => NOW - seconds * 1000;

describe('relativeTime', () => {
  it('speaks the page language', () => {
    expect(relativeTime(ago(5), 'en', NOW)).toBe('now');
    expect(relativeTime(ago(50), 'en', NOW)).toBe('1 min. ago');
    expect(relativeTime(ago(7200), 'en', NOW)).toBe('2 hr. ago');
    expect(relativeTime(ago(7200), 'tr', NOW)).toBe('2 sa. önce');
    expect(relativeTime(ago(86_400), 'tr', NOW)).toBe('dün');
  });

  it('gives the date once it is old, and looks forward too', () => {
    expect(relativeTime(ago(30 * 86_400), 'en', NOW)).toBe('Dec 11, 2026');
    expect(relativeTime(NOW + 3 * 86_400_000, 'en', NOW)).toBe('in 3 days');
  });
});
