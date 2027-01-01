/**
 * Accessibility preferences of this browser (Settings → Accessibility).
 * Device-specific on purpose: a high-contrast monitor at home says nothing
 * about the laptop. `AppearanceRuntime` applies them on every page.
 */
export interface AccessibilityPrefs {
  /** `auto` follows the system; `on` reduces motion even when it does not. */
  reducedMotion: 'auto' | 'on';
  highContrast: 'auto' | 'on' | 'off';
  largeText: boolean;
  /** Focus outlines for the mouse too; the keyboard always gets them. */
  alwaysShowFocus: boolean;
}

export const DEFAULT_ACCESSIBILITY: AccessibilityPrefs = {
  reducedMotion: 'auto',
  highContrast: 'auto',
  largeText: false,
  alwaysShowFocus: false,
};

const STORAGE_KEY = 'lf-accessibility';

export const MOTION_QUERY = '(prefers-reduced-motion: reduce)';
export const CONTRAST_QUERY = '(prefers-contrast: more)';

export function parseAccessibility(value: unknown): AccessibilityPrefs {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    reducedMotion: input.reducedMotion === 'on' ? 'on' : 'auto',
    highContrast: input.highContrast === 'on' || input.highContrast === 'off' ? input.highContrast : 'auto',
    largeText: input.largeText === true,
    alwaysShowFocus: input.alwaysShowFocus === true,
  };
}

export function loadAccessibility(): AccessibilityPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? parseAccessibility(JSON.parse(raw)) : DEFAULT_ACCESSIBILITY;
  } catch {
    return DEFAULT_ACCESSIBILITY;
  }
}

/** False when the browser keeps nothing (storage blocked or full). */
export function storeAccessibility(prefs: AccessibilityPrefs): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}

export function systemWants(query: string): boolean {
  return window.matchMedia?.(query).matches ?? false;
}

export function applyAccessibility(prefs: AccessibilityPrefs): void {
  const root = document.documentElement;
  root.classList.toggle('force-reduced-motion', prefs.reducedMotion === 'on' || systemWants(MOTION_QUERY));
  root.classList.toggle(
    'force-high-contrast',
    prefs.highContrast === 'on' || (prefs.highContrast === 'auto' && systemWants(CONTRAST_QUERY))
  );
  root.classList.toggle('force-large-text', prefs.largeText);
  root.classList.toggle('force-visible-focus', prefs.alwaysShowFocus);
}
