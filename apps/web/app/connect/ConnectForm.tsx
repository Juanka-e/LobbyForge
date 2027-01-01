/**
 * Product Connect — the front door for "I have an instance URL".
 *
 * Identity is instance-local (ADR-006): you enter a community's address
 * and sign in ON THAT COMMUNITY'S OWN SITE — an official hub account does
 * not sign you in there. This form never handles credentials. Rendered by
 * ./page.tsx, in the hub chrome on the official hub.
 *
 * (The phase-1 guest/LiveKit walkthrough this route used to host lives
 * on at /connect/demo — the dev e2e specs still exercise it.)
 */
'use client';

import { useEffect, useState } from 'react';
import { Button, IconButton } from '@/components/ui/Button';
import { TextInput } from '@/components/ui/Controls';
import { FOCUS_RING, hintClass, linkClass, sectionTitleClass } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import { rich } from '@/lib/i18n/rich';

const RECENT_KEY = 'lf-recent-instances';

function normalizeHost(input: string): string | null {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;
  // Accept bare hosts (community.example.com) or full https URLs.
  const candidate = /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    return url.hostname + (url.port ? `:${url.port}` : '');
  } catch {
    return null;
  }
}

/** `hasDirectory`: the official hub, which has a list of communities to send a newcomer to. */
export default function ConnectForm({ hasDirectory = false }: { hasDirectory?: boolean }) {
  const t = useT();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(RECENT_KEY);
      if (raw) setRecent(JSON.parse(raw).filter((h: unknown) => typeof h === 'string').slice(0, 5));
    } catch {
      // localStorage unavailable/blocked — recents are cosmetic, ignore.
    }
  }, []);

  function remember(host: string) {
    setRecent((prev) => {
      const next = [host, ...prev.filter((h) => h !== host)].slice(0, 5);
      try {
        window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  function connect(rawInput: string) {
    const host = normalizeHost(rawInput);
    if (!host) {
      setError(t('auth.connect.invalidAddress'));
      return;
    }
    setError(null);
    remember(host);
    window.open(`https://${host}/login`, '_blank', 'noopener');
  }

  function forget(host: string) {
    setRecent((prev) => {
      const next = prev.filter((h) => h !== host);
      try {
        window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  return (
    <section className="mx-auto w-full max-w-xl px-5 pb-16 pt-10 sm:pt-14">
      <header className="mb-8 text-center">
        <h1 className="text-balance font-display text-[2rem] font-semibold leading-tight tracking-[-0.01em] text-text-primary sm:text-[2.5rem]">
          {t('auth.connect.title')}
        </h1>
        <p className="mt-3 text-pretty text-[0.9375rem] leading-6 text-text-secondary">{t('auth.connect.subtitle')}</p>
      </header>

      <form
        className="flex flex-col gap-3 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          connect(value);
        }}
      >
        <label htmlFor="instance-url" className="sr-only">
          {t('auth.connect.addressLabel')}
        </label>
        <TextInput
          large
          id="instance-url"
          name="instance-url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="community.example.com"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            if (error) setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'instance-url-error' : undefined}
          className="flex-1 font-mono"
        />
        <Button type="submit" variant="primary" size="lg">
          {t('auth.connect.continue')}
        </Button>
      </form>
      {error ? (
        <p id="instance-url-error" role="alert" className="mt-2 text-[0.8125rem] leading-5 text-danger">
          {error}
        </p>
      ) : null}

      <p className={`mt-4 text-pretty text-center ${hintClass}`}>{t('auth.connect.signInElsewhere')}</p>

      {recent.length > 0 ? (
        <div className="mt-8">
          <h2 className={sectionTitleClass}>{t('auth.connect.recent')}</h2>
          <ul className="mt-2 divide-y divide-border-subtle border-y border-border-subtle">
            {recent.map((host) => (
              <li key={host} className="flex items-center gap-2 py-1.5">
                <button
                  type="button"
                  onClick={() => connect(host)}
                  className={`min-w-0 flex-1 truncate rounded-md px-2 py-2 text-left font-mono text-sm text-text-primary transition-colors duration-150 hover:bg-surface-container ${FOCUS_RING}`}
                >
                  {host}
                </button>
                <IconButton icon="close" label={t('auth.connect.removeRecent', { host })} onClick={() => forget(host)} />
              </li>
            ))}
          </ul>
        </div>
      ) : hasDirectory ? (
        <p className={`mt-6 text-center ${hintClass}`}>
          {rich(t('auth.connect.empty'), {
            link: (
              <a href="/discover" className={linkClass}>
                {t('auth.connect.emptyLink')}
              </a>
            ),
          })}
        </p>
      ) : null}

      <p className={`mt-6 text-center ${hintClass}`}>
        {rich(t('auth.connect.desktopHint'), { scheme: <span className="font-mono">lobbyforge://</span> })}
      </p>
    </section>
  );
}
