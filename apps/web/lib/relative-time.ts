/**
 * "5 minutes ago" in the page's language (Intl knows the words, so there
 * is nothing to translate). Older than `maxDays`, the date itself.
 */
export function relativeTime(date: Date | string | number, locale: string, now: number = Date.now(), maxDays = 7): string {
  const then = new Date(date).getTime();
  const seconds = Math.round((then - now) / 1000);
  const ago = Math.abs(seconds);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
  if (ago < 45) return format.format(0, 'second');
  if (ago < 3600) return format.format(Math.trunc(seconds / 60) || Math.sign(seconds), 'minute');
  if (ago < 86_400) return format.format(Math.trunc(seconds / 3600), 'hour');
  if (ago < maxDays * 86_400) return format.format(Math.trunc(seconds / 86_400), 'day');
  return new Date(then).toLocaleDateString(locale, { dateStyle: 'medium' });
}
