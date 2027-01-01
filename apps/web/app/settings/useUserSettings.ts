'use client';

import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { currentPagePath, signInHref } from '@/lib/sign-in-return';
import { announceUserSettings, type SavedUserSettings } from '@/lib/user-settings-event';
import type { SettingsStatus } from './SettingsStickyFooter';

type Section = 'notifications' | 'audio' | 'privacy' | 'keybinds' | 'theme';

/** One section of `/api/settings/me`: loaded, edited as a draft, saved or dropped. */
export interface UserSettings<T> {
  /** The draft; the fallback until `ready`. */
  value: T;
  saved: T;
  ready: boolean;
  dirty: boolean;
  busy: boolean;
  status: SettingsStatus;
  setStatus: (status: SettingsStatus) => void;
  setValue: (next: T | ((current: T) => T)) => void;
  save: () => Promise<boolean>;
  discard: () => void;
}

/**
 * Signed out, a settings page sends the visitor to sign in and back
 * (`/login?next=…`): settings never mint a guest (bot protection would
 * refuse one; docs/CAPTCHA.md §6).
 *
 * `read` turns the stored JSON into `T` and must be stable (a module-level
 * function).
 */
export function useUserSettings<T>(section: Section, read: (stored: unknown) => T): UserSettings<T> {
  const router = useRouter();
  const fallback = useMemo(() => read(undefined), [read]);
  const [value, setValue] = useState<T>(fallback);
  const [saved, setSaved] = useState<T>(fallback);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<SettingsStatus>({ key: 'settings.footer.loading' });
  const draft = useRef(value);
  draft.current = value;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/settings/me', { credentials: 'same-origin', cache: 'no-store' });
        if (cancelled) return;
        if (response.status === 401) {
          router.replace(signInHref(currentPagePath()) as Route);
          return;
        }
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as { settings: SavedUserSettings };
        if (cancelled) return;
        const loaded = read(data.settings[section]);
        setValue(loaded);
        setSaved(loaded);
        setReady(true);
        setStatus({ key: 'settings.footer.ready' });
      } catch {
        if (!cancelled) setStatus({ key: 'settings.footer.loadFailed', tone: 'danger' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [read, router, section]);

  const save = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    setStatus({ key: 'settings.footer.saving' });
    try {
      const response = await fetch('/api/settings/me', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [section]: draft.current }),
      });
      if (!response.ok) throw new Error(String(response.status));
      const data = (await response.json()) as { settings: SavedUserSettings };
      const stored = read(data.settings[section]);
      setValue(stored);
      setSaved(stored);
      setStatus({ key: 'settings.footer.saved' });
      announceUserSettings(data.settings);
      return true;
    } catch {
      setStatus({ key: 'settings.footer.saveFailed', tone: 'danger' });
      return false;
    } finally {
      setBusy(false);
    }
  }, [read, section]);

  const discard = useCallback(() => {
    setValue(saved);
    setStatus({ key: 'settings.footer.ready' });
  }, [saved]);

  const dirty = ready && JSON.stringify(value) !== JSON.stringify(saved);
  return { value, saved, ready, dirty, busy, status, setStatus, setValue, save, discard };
}
