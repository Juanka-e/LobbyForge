'use client';

import { useEffect, useLayoutEffect } from 'react';
import { applyAccessibility, CONTRAST_QUERY, loadAccessibility, MOTION_QUERY } from '@/lib/accessibility-prefs';
import {
  applyAppearanceExtra,
  applyAppearanceTheme,
  coerceTheme,
  loadAppearance,
  loadRememberedTheme,
  rememberTheme,
} from '@/lib/appearance';

/**
 * Applies the viewer's look on every page: the accent, density and
 * accessibility choices this browser keeps, and the account's theme — at
 * once from the last visit, then confirmed by the account. Signed out, the
 * browser keeps the theme it had; a first-time visitor sees the dark one.
 */
export default function AppearanceRuntime({
  signedIn,
  serverTheme = '',
}: {
  signedIn: boolean;
  /** The theme classes the server put on <html>. */
  serverTheme?: string;
}) {
  // Again when the server's classes change (a refresh after a theme
  // switch): React then rewrites <html class>, and ours go with it.
  useLayoutEffect(() => {
    applyAppearanceExtra(loadAppearance());
    applyAccessibility(loadAccessibility());
    const remembered = loadRememberedTheme();
    if (remembered) {
      applyAppearanceTheme(remembered);
      rememberTheme(remembered);
    }
  }, [serverTheme]);

  useEffect(() => {
    const onSystemTheme = () => {
      if (document.documentElement.dataset.lfTheme === 'system') applyAppearanceTheme('system');
    };
    const onSystemAccessibility = () => applyAccessibility(loadAccessibility());
    const listeners: Array<[MediaQueryList, () => void]> = [
      [window.matchMedia('(prefers-color-scheme: light)'), onSystemTheme],
      [window.matchMedia(MOTION_QUERY), onSystemAccessibility],
      [window.matchMedia(CONTRAST_QUERY), onSystemAccessibility],
    ];
    for (const [media, listener] of listeners) media.addEventListener('change', listener);
    return () => {
      for (const [media, listener] of listeners) media.removeEventListener('change', listener);
    };
  }, []);

  // The account's own theme — asked for only with a session, and again
  // when someone signs in without a page load.
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/settings/me', { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { settings?: { theme?: string } };
        if (cancelled) return;
        const theme = coerceTheme(data.settings?.theme);
        applyAppearanceTheme(theme);
        rememberTheme(theme);
      } catch {
        // Best effort: the page keeps the look it started with.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  return null;
}
