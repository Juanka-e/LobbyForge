'use client';

import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { useT } from '@/lib/i18n/client';
import { SETTINGS_RETURN_KEY, settingsCloseTarget } from '@/lib/settings-return';
import { useFocusTrap } from '@/lib/use-focus-trap';

/**
 * Where closing goes: the lobby on a self-hosted instance; on the official
 * hub, the page the visitor came from (or the hub home) — see
 * lib/settings-return.ts. Read at close time, so it is always current.
 */
function closeTarget(): string {
  const official = document.documentElement.dataset.lfDeployment === 'official';
  let remembered: string | null = null;
  try {
    remembered = window.sessionStorage.getItem(SETTINGS_RETURN_KEY);
  } catch {
    remembered = null;
  }
  return settingsCloseTarget({ official, remembered });
}

export default function SettingsModalFrame({ children, label }: { children: ReactNode; label: string }) {
  const t = useT();
  const router = useRouter();
  const frameRef = useRef<HTMLDivElement>(null);
  // The lobby stays mounted underneath: Tab must not wander into it. The
  // window itself takes the focus; the close button is its first stop.
  useFocusTrap(frameRef, { active: true, initialFocus: frameRef });
  // A validated same-origin path (settingsCloseTarget), so the cast only
  // tells typed routes what the checks already guarantee.
  const close = useCallback(() => router.replace(closeTarget() as Route), [router]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const openDialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (openDialogs.length > 1) return;
      event.preventDefault();
      close();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [close]);

  return (
    <div
      ref={frameRef}
      className="fixed inset-0 z-50 h-dvh overflow-hidden bg-background outline-none"
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={label}
    >
      <button
        type="button"
        onClick={close}
        className="absolute right-3 top-2 z-10 grid size-10 place-items-center rounded-lg text-text-secondary transition-colors duration-150 hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary md:right-5 md:top-5"
        aria-label={t('settings.frame.close')}
        title={t('settings.frame.close')}
      >
        <span className="material-symbols-outlined" aria-hidden>close</span>
      </button>
      {children}
    </div>
  );
}
