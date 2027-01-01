/**
 * The look of the last page in this browser, for the server: with it the
 * first byte of HTML already has the right theme, instead of a dark page
 * that turns light once the client code runs. Nothing else reads it.
 */
export const THEME_COOKIE = 'lf_theme';

const THEME_CLASS = {
  dark: 'dark lf-theme-dark',
  dim: 'dark lf-theme-dim',
  light: 'lf-theme-light',
} as const;

/** `<html>` classes for the cookie's value; dark for a first visit. */
export function themeClassFor(value: string | undefined): string {
  return value && Object.hasOwn(THEME_CLASS, value) ? THEME_CLASS[value as keyof typeof THEME_CLASS] : 'dark';
}
