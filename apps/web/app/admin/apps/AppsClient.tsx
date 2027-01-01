'use client';

import { useCallback, useState } from 'react';
import { Button, IconButton } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Switch } from '@/components/ui/Controls';
import { Badge, EmptyState, Notice, PageHeader } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import { adminRefusalText } from '@/lib/profile-action-errors';
import DeveloperDocsLink from '@/app/(developers)/developers/_components/DeveloperDocsLink';

export interface AppView {
  id: string;
  name: string;
  version: string;
  type: 'game' | 'activity' | 'utility';
  summary: string | null;
  trustLevel: string | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  installed: boolean;
  enabled: boolean;
}

/** Message keys for the catalogue trust levels; anything else shows as-is. */
const TRUST_LABEL_KEYS: Record<string, string> = {
  official: 'admin.apps.trustOfficial',
  'verified-community': 'admin.apps.trustVerified',
  unverified: 'admin.apps.trustUnverified',
};

export default function AppsClient({
  serverId,
  initialApps,
  loadFailed,
}: {
  serverId: string;
  initialApps: AppView[];
  loadFailed: boolean;
}) {
  const t = useT();
  const [apps, setApps] = useState<AppView[]>(initialApps);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<AppView | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const mutate = useCallback(
    async (app: AppView, next: { installed: boolean; enabled: boolean }) => {
      setBusyId(app.id);
      setError(null);
      setMessage(null);
      try {
        const res = next.installed
          ? await fetch(`/api/servers/${serverId}/apps`, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ pluginId: app.id, enabled: next.enabled }),
            })
          : await fetch(`/api/servers/${serverId}/apps`, {
              method: 'DELETE',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ pluginId: app.id }),
            });
        if (!res.ok) {
          const detail = (await res.json().catch(() => ({}))) as { error?: string };
          setError(adminRefusalText(t, detail, t('admin.apps.requestFailed')));
          return;
        }
        setApps((current) =>
          current.map((entry) => (entry.id === app.id ? { ...entry, ...next } : entry))
        );
        setMessage(
          next.installed
            ? next.enabled
              ? t('admin.apps.installedEnabled', { name: app.name })
              : t('admin.apps.installedDisabled', { name: app.name })
            : t('admin.apps.removed', { name: app.name })
        );
      } catch {
        setError(t('shell.profile.error.network'));
      } finally {
        setBusyId(null);
        setRemoving(null);
      }
    },
    [serverId, t]
  );

  return (
    <>
      <PageHeader title={t('admin.apps.title')} description={t('admin.apps.intro')}>
        <DeveloperDocsLink topic="plugins" className="mt-2" />
      </PageHeader>

      {loadFailed ? (
        <Notice tone="danger" className="mb-6">
          {t('admin.apps.loadError')}
        </Notice>
      ) : null}
      {error ? (
        <Notice tone="danger" className="mb-6">
          {error}
        </Notice>
      ) : null}
      {message ? (
        <Notice tone="success" role="status" className="mb-6">
          {message}
        </Notice>
      ) : null}

      {apps.length === 0 ? (
        loadFailed ? null : (
          <EmptyState icon="sports_esports" title={t('admin.apps.empty')} />
        )
      ) : (
        <ul className="divide-y divide-border-subtle border-t border-border-subtle">
          {apps.map((app) => {
            const busy = busyId === app.id;
            const trustKey = app.trustLevel ? TRUST_LABEL_KEYS[app.trustLevel] : undefined;
            const facts = [
              app.minPlayers || app.maxPlayers
                ? t('admin.apps.playerRange', {
                    min: app.minPlayers ?? 1,
                    max: app.maxPlayers ?? t('admin.apps.playerRangeAny'),
                  })
                : null,
              t('admin.apps.version', { version: app.version }),
            ].filter(Boolean);
            return (
              <li key={app.id} className="flex items-start gap-4 py-4">
                <div className="min-w-0 flex-1">
                  <h2 className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold leading-6 text-text-primary">
                    {app.name}
                    {app.trustLevel ? (
                      <Badge tone={app.trustLevel === 'unverified' ? 'warning' : 'neutral'} icon={app.trustLevel === 'unverified' ? undefined : 'verified'}>
                        {trustKey ? t(trustKey) : app.trustLevel}
                      </Badge>
                    ) : null}
                  </h2>
                  {app.summary ? <p className="mt-0.5 max-w-2xl text-pretty text-sm leading-6 text-text-secondary">{app.summary}</p> : null}
                  <p className="mt-0.5 text-[0.8125rem] leading-5 text-text-muted">{facts.join(' · ')}</p>
                </div>
                <div className="flex flex-none items-center gap-3 pt-0.5">
                  {app.installed ? (
                    <>
                      <IconButton
                        icon="delete"
                        danger
                        label={t('admin.apps.removeNamed', { name: app.name })}
                        disabled={busy}
                        onClick={() => setRemoving(app)}
                      />
                      <Switch
                        label={t('admin.apps.enableNamed', { name: app.name })}
                        checked={app.enabled}
                        disabled={busy}
                        onChange={(enabled) => void mutate(app, { installed: true, enabled })}
                      />
                    </>
                  ) : (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void mutate(app, { installed: true, enabled: true })}
                      aria-label={t('admin.apps.installNamed', { name: app.name })}
                    >
                      {busy ? t('admin.apps.working') : t('admin.apps.install')}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {removing ? (
        <ConfirmDialog
          title={t('admin.apps.confirmRemove', { name: removing.name })}
          confirmLabel={t('admin.apps.remove')}
          busy={busyId !== null}
          onConfirm={() => void mutate(removing, { installed: false, enabled: false })}
          onClose={() => setRemoving(null)}
        >
          {t('admin.apps.confirmRemoveBody')}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
