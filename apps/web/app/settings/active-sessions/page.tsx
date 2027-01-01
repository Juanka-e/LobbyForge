'use client';

import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import SettingsShell from '@/app/SettingsShell';
import { Button } from '@/components/ui/Button';
import { Badge, EmptyState, Hint, Notice, PageHeader, Section } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import type { Translator } from '@/lib/i18n/core';
import { currentPagePath, signInHref } from '@/lib/sign-in-return';

/**
 * User Settings → Active Sessions: every browser signed in to this
 * account, from the session fingerprints in Redis. The current one is
 * shown first and cannot be revoked here (that is signing out). A session
 * expires after 7 days without a visit.
 */
interface SessionFingerprint {
  gid: string;
  ipAddress: string;
  browser: string;
  os: string;
  deviceType: string;
  location: string;
  createdAt: number;
  lastSeen: number;
}

function timeAgo(ts: number, t: Translator): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return t('settings.sessions.time.justNow');
  if (diff < 3600_000) return t('settings.sessions.time.minutes', { count: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return t('settings.sessions.time.hours', { count: Math.floor(diff / 3600_000) });
  return t('settings.sessions.time.days', { count: Math.floor(diff / 86_400_000) });
}

/**
 * Browser and OS names are data (Chrome, Windows) — except the parser's
 * own 'Unknown', and the device classes it picks from a fixed set.
 */
function parsedName(value: string, t: Translator): string {
  return value === 'Unknown' ? t('settings.sessions.unknown') : value;
}

function browserOnOs(session: SessionFingerprint, t: Translator): string {
  return t('settings.sessions.browserOnOs', { browser: parsedName(session.browser, t), os: parsedName(session.os, t) });
}

function deviceIcon(deviceType: string): string {
  if (deviceType === 'Mobile') return 'smartphone';
  if (deviceType === 'Tablet') return 'tablet';
  return 'computer';
}

/** The session tracker stores 'unknown' when no client IP could be read. */
function ipLabel(ip: string | null | undefined, t: Translator): string {
  return !ip || ip === 'unknown' ? t('settings.sessions.unknownIp') : ip;
}

export default function ActiveSessionsPage() {
  const t = useT();
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionFingerprint[]>([]);
  const [currentGid, setCurrentGid] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/settings/me/sessions', { credentials: 'same-origin' });
      if (res.status === 401) {
        router.replace(signInHref(currentPagePath()) as Route);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { sessions: SessionFingerprint[] };
      // Which of them is this browser: the session endpoint knows.
      const guestRes = await fetch('/api/auth/guest', { credentials: 'same-origin' });
      const guest = guestRes.ok ? ((await guestRes.json()) as { guest?: { gid?: string } }) : null;
      setCurrentGid(guest?.guest?.gid ?? null);
      setSessions(data.sessions);
      setError(null);
    } catch {
      setError(t('settings.sessions.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [router, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function revoke(gid: string) {
    setBusy(gid);
    setError(null);
    try {
      const res = await fetch('/api/settings/me/sessions', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'revoke', gid }),
      });
      if (!res.ok) {
        setError(t('settings.sessions.revokeFailed', { status: res.status }));
        return;
      }
      await load();
    } catch {
      setError(t('settings.sessions.revokeNetwork'));
    } finally {
      setBusy(null);
    }
  }

  const current = sessions.find((session) => session.gid === currentGid);
  const others = sessions.filter((session) => session.gid !== currentGid).sort((a, b) => b.lastSeen - a.lastSeen);

  return (
    <SettingsShell scope="user">
      <PageHeader title={t('settings.nav.user.sessions')} description={t('settings.sessions.description')} />
      {error ? (
        <Notice tone="danger" className="mb-6">
          {error}
        </Notice>
      ) : null}

      <Section title={t('settings.sessions.thisDevice')}>
        <SessionRow
          icon={current ? deviceIcon(current.deviceType) : 'computer'}
          name={current ? browserOnOs(current, t) : t('settings.sessions.thisBrowser')}
          badge={<Badge tone="success">{t('settings.sessions.activeNow')}</Badge>}
          details={
            current
              ? [ipLabel(current.ipAddress, t), current.location, t('settings.sessions.firstSeen', { time: timeAgo(current.createdAt, t) })]
              : []
          }
        />
      </Section>

      <Section
        title={
          others.length > 0 ? t('settings.sessions.othersCount', { count: others.length }) : t('settings.sessions.others')
        }
      >
        {loading ? (
          <p className="py-2 text-sm text-text-muted">{t('common.loading')}</p>
        ) : others.length === 0 ? (
          <EmptyState icon="devices" title={t('settings.sessions.empty')} />
        ) : (
          <ul className="divide-y divide-border-subtle">
            {others.map((session) => {
              const name = browserOnOs(session, t);
              return (
                <li key={session.gid}>
                  <SessionRow
                    icon={deviceIcon(session.deviceType)}
                    name={name}
                    details={[
                      ipLabel(session.ipAddress, t),
                      session.location,
                      t('settings.sessions.lastSeen', { time: timeAgo(session.lastSeen, t) }),
                      t('settings.sessions.firstSeen', { time: timeAgo(session.createdAt, t) }),
                    ]}
                    action={
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={busy === session.gid}
                        onClick={() => void revoke(session.gid)}
                        aria-label={t('settings.sessions.revokeAria', { device: name })}
                      >
                        {busy === session.gid ? t('settings.sessions.revoking') : t('settings.sessions.revoke')}
                      </Button>
                    }
                  />
                </li>
              );
            })}
          </ul>
        )}
        <Hint className="mt-5">{t('settings.sessions.note')}</Hint>
      </Section>
    </SettingsShell>
  );
}

function SessionRow({
  icon,
  name,
  badge,
  details,
  action,
}: {
  icon: string;
  name: string;
  badge?: React.ReactNode;
  details: string[];
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3.5 py-3">
      <span className="grid size-10 flex-none place-items-center rounded-lg bg-surface-container text-text-secondary">
        <span className="material-symbols-outlined text-[20px]" aria-hidden>
          {icon}
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
          {name}
          {badge}
        </p>
        <p className="mt-0.5 break-words text-[0.8125rem] leading-5 text-text-muted">{details.filter(Boolean).join(' · ')}</p>
      </div>
      {action}
    </div>
  );
}
