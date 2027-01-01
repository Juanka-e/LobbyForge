import { THEME_COOKIE } from './theme-cookie';
import { deriveAccent, type ResolvedTheme } from './accent';

/**
 * How the app looks on this device: the theme (kept on the account), and
 * accent, density and chat display (kept in this browser). One module
 * reads, stores and applies them for `AppearanceRuntime` (every page) and
 * Settings → Appearance (the live preview).
 */
export type ThemeChoice = 'dark' | 'dim' | 'light' | 'system';
export type Density = 'comfortable' | 'compact';

export interface AppearanceExtra {
  accent: string;
  density: Density;
  compactMessageSpacing: boolean;
  showAvatarsInChat: boolean;
  hideEmptyChannels: boolean;
}

export const DEFAULT_APPEARANCE: AppearanceExtra = {
  accent: '#8FB8FF',
  density: 'comfortable',
  compactMessageSpacing: false,
  showAvatarsInChat: true,
  hideEmptyChannels: false,
};

const EXTRA_KEY = 'lf-appearance';
/** The last theme applied for an account, so the next page starts in it. */
const THEME_KEY = 'lf-theme';

export function normalizeHex(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_APPEARANCE.accent;
  const trimmed = value.trim().toUpperCase().replace(/^#/, '');
  return /^[0-9A-F]{6}$/.test(trimmed) ? `#${trimmed}` : DEFAULT_APPEARANCE.accent;
}

export function coerceTheme(value: unknown): ThemeChoice {
  return value === 'dark' || value === 'dim' || value === 'light' || value === 'system' ? value : 'dark';
}

export function resolveTheme(theme: ThemeChoice): ResolvedTheme {
  if (theme !== 'system') return theme;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function parseAppearance(value: unknown): AppearanceExtra {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? (value as Partial<AppearanceExtra>) : {};
  const bool = (key: 'compactMessageSpacing' | 'showAvatarsInChat' | 'hideEmptyChannels') =>
    typeof input[key] === 'boolean' ? input[key] : DEFAULT_APPEARANCE[key];
  return {
    accent: normalizeHex(input.accent),
    density: input.density === 'compact' ? 'compact' : 'comfortable',
    compactMessageSpacing: bool('compactMessageSpacing'),
    showAvatarsInChat: bool('showAvatarsInChat'),
    hideEmptyChannels: bool('hideEmptyChannels'),
  };
}

export function loadAppearance(): AppearanceExtra {
  try {
    const raw = window.localStorage.getItem(EXTRA_KEY);
    return raw ? parseAppearance(JSON.parse(raw)) : DEFAULT_APPEARANCE;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

/** False when the browser keeps nothing (storage blocked or full). */
export function storeAppearance(extra: AppearanceExtra): boolean {
  try {
    window.localStorage.setItem(EXTRA_KEY, JSON.stringify(extra));
    return true;
  } catch {
    return false;
  }
}

export function loadRememberedTheme(): ThemeChoice | null {
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    return raw ? coerceTheme(raw) : null;
  } catch {
    return null;
  }
}

/** Keeps the theme for the next page: the choice here, what it means right now in a cookie for the server. */
export function rememberTheme(theme: ThemeChoice): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // The cookie below is enough for the first paint.
  }
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${THEME_COOKIE}=${resolveTheme(theme)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

/**
 * The accent the user PICKED, remembered so a theme switch can re-derive
 * from it rather than from the already-adapted value (which would darken
 * a little further on every switch).
 */
let preferredAccent = DEFAULT_APPEARANCE.accent;

/**
 * The accent is an inline custom property, so it beats every `.lf-theme-*`
 * rule — a light theme cannot declare its own. Rather than fight the
 * preference, honour it and make it readable: see `deriveAccent`.
 */
function applyAccent(): void {
  const root = document.documentElement;
  const theme: ResolvedTheme = root.classList.contains('lf-theme-light')
    ? 'light'
    : root.classList.contains('lf-theme-dim')
      ? 'dim'
      : 'dark';
  const { accent, onAccent } = deriveAccent(preferredAccent, theme);
  root.style.setProperty('--lf-user-accent', accent);
  root.style.setProperty('--lf-on-accent', onAccent);
  root.style.setProperty('--lf-on-accent-container', onAccent);
}

export function applyAppearanceTheme(theme: ThemeChoice): void {
  const root = document.documentElement;
  const resolved = resolveTheme(theme);
  root.classList.toggle('dark', resolved !== 'light');
  root.classList.toggle('lf-theme-dark', resolved === 'dark');
  root.classList.toggle('lf-theme-dim', resolved === 'dim');
  root.classList.toggle('lf-theme-light', resolved === 'light');
  root.dataset.lfTheme = theme;
  // The accent depends on the theme, so it has to follow it.
  applyAccent();
}

export function applyAppearanceExtra(extra: AppearanceExtra): void {
  const root = document.documentElement;
  preferredAccent = normalizeHex(extra.accent);
  applyAccent();
  root.classList.toggle('lf-density-compact', extra.density === 'compact');
  root.classList.toggle('lf-chat-compact', extra.compactMessageSpacing);
  root.classList.toggle('lf-chat-hide-avatars', !extra.showAvatarsInChat);
  root.classList.toggle('lf-hide-empty-channels', extra.hideEmptyChannels);
}
