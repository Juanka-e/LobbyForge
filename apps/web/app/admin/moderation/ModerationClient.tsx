'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Badge, Notice, PageHeader, Section, type Tone } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';

interface PendingPlugin {
  pluginId: string;
  name: string;
  version: string;
  publisher: string;
  category: string | null;
  summary: string | null;
  submittedAt: string;
}

interface RegistryInstance {
  instanceId: string;
  name: string;
  domain: string;
  isVerified: boolean;
  isListed: boolean;
  isBlocked: boolean;
  /** Where the entry stands (security-review HUB-003); blocked has its own badge. */
  status?: 'blocked' | 'pending' | 'stale' | 'listed';
  onlineUsers: number;
  lastHeartbeatAt: string | null;
}

interface InstanceReport {
  id: string;
  instanceId: string;
  reporterName: string | null;
  reason: string;
  detail: string | null;
  status: string;
  createdAt: string;
}

/** The reasons `/api/directory/{id}/report` accepts; anything else shows as-is. */
const REASON_LABEL_KEYS: Record<string, string> = {
  spam: 'admin.moderation.reason.spam',
  nsfw: 'admin.moderation.reason.nsfw',
  abuse: 'admin.moderation.reason.abuse',
  malware: 'admin.moderation.reason.malware',
  other: 'admin.moderation.reason.other',
};

/** Directory entry status badges; `blocked` keeps its own red badge. */
const INSTANCE_STATUS_BADGES: Record<string, { key: string; tone: Tone }> = {
  pending: { key: 'admin.moderation.status.pending', tone: 'warning' },
  stale: { key: 'admin.moderation.status.stale', tone: 'neutral' },
  listed: { key: 'admin.moderation.status.listed', tone: 'success' },
};

const REPORT_STATUS_LABEL_KEYS: Record<string, string> = {
  pending: 'admin.moderation.reportStatus.pending',
  dismissed: 'admin.moderation.reportStatus.dismissed',
  actioned: 'admin.moderation.reportStatus.actioned',
};

interface ModerationData {
  pendingPlugins: PendingPlugin[];
  registryInstances: RegistryInstance[];
  reports?: InstanceReport[];
}

export default function ModerationClient() {
  const t = useT();
  const [data, setData] = useState<ModerationData>({ pendingPlugins: [], registryInstances: [], reports: [] });
  const [loading, setLoading] = useState(true);
  const [actioning, setActioning] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [loadFailed, setLoadFailed] = useState(false);
  const [blocking, setBlocking] = useState<RegistryInstance | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/moderation', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(String(res.status));
      setData(await res.json());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  /** A report or directory decision; the list reloads either way. */
  async function decide(id: string, body: Record<string, unknown>) {
    setActioning(id);
    setReviewError(null);
    try {
      const res = await fetch('/api/admin/moderation', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) setReviewError(t('admin.moderation.actionFailed'));
      await reload();
    } catch {
      setReviewError(t('admin.moderation.actionFailed'));
    } finally {
      setActioning(null);
      setBlocking(null);
    }
  }

  useEffect(() => {
    void reload();
  }, [reload]);

  /**
   * Sends the version on screen: if the publisher resubmitted since this
   * list loaded, the server refuses (409 `version_changed`) instead of
   * approving a version nobody looked at, and the list reloads with it.
   */
  async function reviewPlugin(plugin: PendingPlugin, decision: 'approved' | 'rejected') {
    setActioning(plugin.pluginId);
    setReviewError(null);
    try {
      const res = await fetch('/api/marketplace/review', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pluginId: plugin.pluginId, decision, version: plugin.version }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; version?: string };
        setReviewError(
          data.code === 'version_changed' && data.version
            ? t('admin.moderation.versionChanged', { name: plugin.name, version: data.version })
            : t('admin.moderation.reviewFailed', { reason: data.error ?? String(res.status) })
        );
      }
      await reload();
    } catch {
      setReviewError(t('admin.moderation.actionFailed'));
    } finally {
      setActioning(null);
    }
  }

  const dateFormat = new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium' });
  const reports = data.reports ?? [];
  const waiting = reports.filter((report) => report.status === 'pending').length;
  const communityName = (id: string) => data.registryInstances.find((instance) => instance.instanceId === id)?.name ?? id;

  return (
    <>
      <PageHeader title={t('admin.moderation.title')} description={t('admin.moderation.intro')} />

      {loading ? (
        <p className="text-sm text-text-muted">{t('admin.moderation.loading')}</p>
      ) : (
        <>
          {loadFailed ? (
            <Notice tone="danger" className="mb-6">
              {t('admin.moderation.loadFailed')}
            </Notice>
          ) : null}
          {reviewError ? (
            <Notice tone="warning" role="alert" className="mb-6">
              {reviewError}
            </Notice>
          ) : null}

          <Section title={t('admin.moderation.pluginQueue', { count: data.pendingPlugins.length })}>
            {data.pendingPlugins.length === 0 ? (
              <p className="text-sm text-text-muted">{t('admin.moderation.noPending')}</p>
            ) : (
              <ul className="divide-y divide-border-subtle">
                {data.pendingPlugins.map((plugin) => (
                  <li key={plugin.pluginId} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
                    <div className="min-w-0 flex-1 basis-64">
                      <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                        {plugin.name}
                        <span className="font-normal text-text-muted">v{plugin.version}</span>
                        {plugin.category ? <Badge>{plugin.category}</Badge> : null}
                      </h3>
                      {plugin.summary ? <p className="text-pretty text-sm leading-6 text-text-secondary">{plugin.summary}</p> : null}
                      <p className="text-[0.8125rem] leading-5 text-text-muted">
                        {t('admin.moderation.submittedBy', {
                          publisher: plugin.publisher,
                          date: dateFormat.format(new Date(plugin.submittedAt)),
                        })}
                      </p>
                    </div>
                    <div className="flex flex-none gap-2">
                      <Button size="sm" variant="primary" onClick={() => void reviewPlugin(plugin, 'approved')} disabled={actioning === plugin.pluginId}>
                        {t('admin.moderation.approve')}
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => void reviewPlugin(plugin, 'rejected')} disabled={actioning === plugin.pluginId}>
                        {t('admin.moderation.reject')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title={t('admin.moderation.reportsTitle', { count: waiting })}>
            {reports.length === 0 ? (
              <p className="text-sm text-text-muted">{t('admin.moderation.noReports')}</p>
            ) : (
              <ul className="divide-y divide-border-subtle">
                {reports.map((report) => (
                  <li key={report.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
                    <div className="min-w-0 flex-1 basis-64">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                        {communityName(report.instanceId)}
                        <Badge tone={report.status === 'pending' ? 'warning' : 'neutral'}>
                          {REASON_LABEL_KEYS[report.reason] ? t(REASON_LABEL_KEYS[report.reason]!) : report.reason}
                        </Badge>
                        {report.status === 'pending' ? null : (
                          <span className="text-[0.8125rem] font-normal text-text-muted">
                            {REPORT_STATUS_LABEL_KEYS[report.status] ? t(REPORT_STATUS_LABEL_KEYS[report.status]!) : report.status}
                          </span>
                        )}
                      </p>
                      {report.detail ? <p className="whitespace-pre-wrap break-words text-sm leading-6 text-text-secondary">{report.detail}</p> : null}
                      <p className="text-[0.8125rem] leading-5 text-text-muted">
                        {t('admin.moderation.reportMeta', {
                          reporter: report.reporterName ?? t('admin.moderation.unknownReporter'),
                          date: dateFormat.format(new Date(report.createdAt)),
                        })}
                      </p>
                    </div>
                    {report.status === 'pending' ? (
                      <div className="flex flex-none gap-2">
                        <Button
                          size="sm"
                          onClick={() => void decide(report.id, { type: 'report', reportId: report.id, action: 'dismiss' })}
                          disabled={actioning === report.id}
                        >
                          {t('admin.moderation.dismiss')}
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => void decide(report.id, { type: 'report', reportId: report.id, action: 'actioned' })}
                          disabled={actioning === report.id}
                        >
                          {t('admin.moderation.markActioned')}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title={t('admin.moderation.directoryTitle', { count: data.registryInstances.length })}>
            {data.registryInstances.length === 0 ? (
              <p className="text-sm text-text-muted">{t('admin.moderation.noInstances')}</p>
            ) : (
              <ul className="divide-y divide-border-subtle">
                {data.registryInstances.map((instance) => {
                  const badge = instance.isBlocked
                    ? { key: 'admin.moderation.blocked', tone: 'danger' as Tone }
                    : instance.status
                      ? INSTANCE_STATUS_BADGES[instance.status]
                      : undefined;
                  const busy = actioning === instance.instanceId;
                  return (
                    <li key={instance.instanceId} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                      <div className="min-w-0 flex-1 basis-64">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="min-w-0 truncate text-sm font-medium text-text-primary">{instance.name}</span>
                          {instance.isVerified ? (
                            <span className="material-symbols-outlined text-[16px] text-primary" role="img" aria-label={t('admin.moderation.verified')}>
                              verified
                            </span>
                          ) : null}
                          {badge ? <Badge tone={badge.tone}>{t(badge.key)}</Badge> : null}
                        </p>
                        <p className="truncate text-[0.8125rem] leading-5 text-text-muted">
                          {instance.domain} · {t('admin.moderation.onlineCount', { count: instance.onlineUsers })}
                        </p>
                      </div>
                      <div className="flex flex-none gap-2">
                        <Button
                          size="sm"
                          onClick={() =>
                            void decide(instance.instanceId, {
                              type: 'instance',
                              instanceId: instance.instanceId,
                              action: instance.isListed ? 'unlist' : 'list',
                            })
                          }
                          disabled={busy}
                        >
                          {instance.isListed ? t('admin.moderation.unlist') : t('admin.moderation.list')}
                        </Button>
                        {instance.isBlocked ? null : (
                          <Button size="sm" variant="danger" onClick={() => setBlocking(instance)} disabled={busy}>
                            {t('admin.moderation.block')}
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        </>
      )}

      {blocking ? (
        <ConfirmDialog
          title={t('admin.moderation.confirmBlock', { name: blocking.name })}
          confirmLabel={t('admin.moderation.block')}
          busy={actioning !== null}
          onConfirm={() => void decide(blocking.instanceId, { type: 'instance', instanceId: blocking.instanceId, action: 'block' })}
          onClose={() => setBlocking(null)}
        >
          {t('admin.moderation.confirmBlockBody')}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
