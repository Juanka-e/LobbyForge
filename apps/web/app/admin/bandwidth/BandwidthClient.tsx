'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Badge, EmptyState, Hint, Notice, PageHeader, Section, Stats } from '@/components/ui/Page';
import { formatByteSize } from '@/lib/byte-size';
import { useT } from '@/lib/i18n/client';

/**
 * M21.5-bandwidth — how much voice and video traffic members report
 * (`/api/admin/bandwidth`, read again every 30 s), and the alert when a
 * community's traffic this month passes `LOBBYFORGE_BANDWIDTH_ALERT_BYTES`.
 */

interface HourlyPoint {
  hour: string;
  bytes: number;
}

interface ServerTotal {
  serverId: string;
  serverName: string;
  totalBytes: number;
  monthBytes: number;
  todayBytes: number;
  alertTriggered: boolean;
  hourly: HourlyPoint[];
}

interface Response {
  totals: ServerTotal[];
}

const POLL_INTERVAL_MS = 30_000;
export default function BandwidthClient({ thresholdBytes }: { thresholdBytes: number | null }) {
  const t = useT();
  const [totals, setTotals] = useState<ServerTotal[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<'load' | 'acknowledge' | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/bandwidth', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Response;
      setTotals(data.totals);
      setFailed(null);
    } catch {
      setFailed('load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(load, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [load]);

  async function acknowledge(serverId: string) {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/bandwidth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'acknowledge-alert', serverId }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await load();
    } catch {
      setFailed('acknowledge');
    } finally {
      setBusy(false);
    }
  }

  const size = (bytes: number) => formatByteSize(bytes, t.locale);

  return (
    <>
      <PageHeader title={t('admin.bandwidth.title')} description={t('admin.bandwidth.intro')} />

      {failed ? (
        <Notice tone="danger" className="mb-6">
          {t(failed === 'load' ? 'admin.bandwidth.loadFailed' : 'admin.bandwidth.acknowledgeFailed')}
        </Notice>
      ) : null}

      {loading ? (
        <p className="text-sm text-text-muted">{t('common.loading')}</p>
      ) : totals.length === 0 ? (
        failed ? null : (
          <EmptyState icon="network_check" title={t('admin.bandwidth.empty')} />
        )
      ) : (
        totals.map((total) => (
          <Section
            key={total.serverId}
            title={
              <span className="flex items-center gap-2">
                {total.serverName}
                {total.alertTriggered ? <Badge tone="warning">{t('admin.bandwidth.overBudget')}</Badge> : null}
              </span>
            }
          >
            {total.alertTriggered ? (
              <div className="mb-5 flex flex-wrap items-center gap-3">
                <Notice tone="warning" className="flex-1 basis-72">
                  {t('admin.bandwidth.alertBody')}
                </Notice>
                <Button onClick={() => void acknowledge(total.serverId)} disabled={busy}>
                  {t('admin.bandwidth.acknowledge')}
                </Button>
              </div>
            ) : null}
            <Stats
              items={[
                { label: t('admin.bandwidth.todayLabel'), value: size(total.todayBytes), hint: t('admin.bandwidth.todaySub') },
                { label: t('admin.bandwidth.monthLabel'), value: size(total.monthBytes), hint: t('admin.bandwidth.monthSub') },
                { label: t('admin.bandwidth.totalLabel'), value: size(total.totalBytes) },
                {
                  label: t('admin.bandwidth.alertStatusLabel'),
                  value: thresholdBytes ? size(thresholdBytes) : t('admin.bandwidth.noThreshold'),
                },
              ]}
            />
            <HourlyChart hourly={total.hourly} />
          </Section>
        ))
      )}

      <Hint className="mt-8">
        {t('admin.bandwidth.footnote')}
        {thresholdBytes ? null : ` ${t('admin.bandwidth.footnoteNoThreshold', { envVar: 'LOBBYFORGE_BANDWIDTH_ALERT_BYTES' })}`}
      </Hint>
    </>
  );
}

/** The last 24 hours, one bar each, in the viewer's own time zone. */
function HourlyChart({ hourly }: { hourly: HourlyPoint[] }) {
  const t = useT();
  const peak = Math.max(0, ...hourly.map((point) => point.bytes));
  // Labels are YYYY-MM-DDTHH in UTC.
  const time = new Intl.DateTimeFormat(t.locale, { hour: '2-digit', minute: '2-digit' });
  const label = (hour: string) => time.format(new Date(`${hour}:00:00Z`));

  return (
    <div className="mt-6">
      <h3 className="mb-2 text-sm font-medium text-text-primary">{t('admin.bandwidth.last24h')}</h3>
      {peak === 0 ? (
        <p className="text-sm text-text-muted">{t('admin.bandwidth.noData')}</p>
      ) : (
        <>
          <ol className="flex h-28 items-end gap-0.5 border-b border-border-strong">
            {hourly.map((point) => {
              const text = `${label(point.hour)}: ${formatByteSize(point.bytes, t.locale)}`;
              return (
                <li key={point.hour} title={text} className="group flex h-full flex-1 items-end">
                  <span className="sr-only">{text}</span>
                  <span
                    aria-hidden
                    className="w-full rounded-t-sm bg-primary/60 transition-colors duration-150 group-hover:bg-primary"
                    style={{ height: point.bytes > 0 ? `${Math.max(2, (point.bytes / peak) * 100)}%` : 0 }}
                  />
                </li>
              );
            })}
          </ol>
          <div className="mt-1 flex justify-between text-xs tabular-nums text-text-muted" aria-hidden>
            <span>{hourly[0] ? label(hourly[0].hour) : ''}</span>
            <span>{t('admin.bandwidth.peak', { amount: formatByteSize(peak, t.locale) })}</span>
            <span>{hourly.length > 0 ? label(hourly[hourly.length - 1]!.hour) : ''}</span>
          </div>
        </>
      )}
    </div>
  );
}
