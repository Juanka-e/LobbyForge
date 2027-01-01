import type { Metadata } from 'next';
import type { Route } from 'next';
import Link from 'next/link';
import { getSystemUpdateRunById, listSystemUpdateEvents } from '@lobbyforge/db';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { getDb } from '@/lib/db';
import { getTranslator } from '@/lib/i18n/server';
import SettingsShell from '@/app/SettingsShell';
import { CommandLine } from '@/components/ui/CommandLine';
import { Badge, EmptyState, Notice, PageHeader, Section, Stats } from '@/components/ui/Page';
import { FOCUS_RING, linkClass } from '@/components/ui/styles';
import { runAction, runStatus } from '../run-labels';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface PageProps {
  params: Promise<{ runId: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('updates', 'admin.updates.run.title');
}

/**
 * One update run, under the updates section. The admin layout no longer
 * draws the settings shell (a refused page must not show its 404 inside
 * it), so this page draws its own like every other admin page.
 */
export default async function UpdateRunPage({ params }: PageProps) {
  const access = await requireAdminSection('updates');
  const t = await getTranslator();
  const { runId } = await params;
  const [run, events] = await Promise.all([
    getSystemUpdateRunById(getDb(), runId).catch(() => null),
    listSystemUpdateEvents(getDb(), runId).catch(() => []),
  ]);
  const back = (
    <Link href={'/admin/updates' as Route} className={`inline-flex items-center gap-1 ${linkClass}`}>
      <span className="material-symbols-outlined text-[18px] rtl:-scale-x-100" aria-hidden>
        arrow_back
      </span>
      {t('admin.updates.run.back')}
    </Link>
  );
  if (!run) {
    return (
      <SettingsShell scope="community" sections={access.sections}>
        <PageHeader title={t('admin.updates.run.title')} />
        <EmptyState icon="search_off" title={t('admin.updates.run.notFound')} action={back} />
      </SettingsShell>
    );
  }

  const rollbackCommand = typeof run.plan.rollbackCommand === 'string' ? run.plan.rollbackCommand : null;
  const status = runStatus(t, run.status);
  const dateFormat = new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'medium' });

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <div className="mb-3">{back}</div>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t('admin.updates.run.title')}
            <Badge tone={status.tone}>{status.label}</Badge>
          </span>
        }
        description={dateFormat.format(run.startedAt)}
      />
      <Section title={t('admin.updates.run.summary')}>
        <Stats
          items={[
            { label: t('admin.updates.run.action'), value: runAction(t, run.action) },
            { label: t('admin.updates.run.version'), value: t('admin.updates.run.versionRange', { from: run.fromVersion, to: run.toVersion }) },
            { label: t('admin.updates.run.backup'), value: run.backupId ?? t('admin.updates.value.none') },
          ]}
        />
        {run.failures.length > 0 ? (
          <Notice tone={run.status === 'failed' ? 'danger' : 'warning'} className="mt-5">
            <p>{t('admin.updates.run.failures')}</p>
            <ul className="mt-1 list-disc pl-5 text-[0.8125rem] leading-6" lang="en">
              {run.failures.map((failure) => (
                <li key={failure}>{failure}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
      </Section>

      <Section title={t('admin.updates.run.events')}>
        {events.length > 0 ? (
          <ol className="divide-y divide-border-subtle">
            {events.map((event) => (
              <li key={event.id} className="py-2.5">
                <p className={`text-sm ${event.level === 'error' ? 'text-danger' : 'text-text-primary'}`} lang="en">
                  {event.message}
                </p>
                <p className="text-[0.8125rem] leading-5 text-text-muted">
                  <time dateTime={event.createdAt.toISOString()}>{dateFormat.format(event.createdAt)}</time>
                  {event.stepId ? ` · ${event.stepId}` : ''}
                </p>
                {Object.keys(event.metadata).length > 0 ? <Json value={event.metadata} /> : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-text-muted">{t('admin.updates.run.noEvents')}</p>
        )}
      </Section>

      {rollbackCommand ? (
        <Section title={t('admin.updates.run.rollbackCommand')}>
          <CommandLine command={rollbackCommand} />
        </Section>
      ) : null}

      <Section title={t('admin.updates.run.technical')}>
        <div className="grid gap-4">
          <div>
            <h3 className="mb-1.5 text-sm font-medium text-text-primary">{t('admin.updates.run.gates')}</h3>
            <Json value={run.gates} />
          </div>
          <div>
            <h3 className="mb-1.5 text-sm font-medium text-text-primary">{t('admin.updates.run.planSnapshot')}</h3>
            <Json value={run.plan} />
          </div>
        </div>
      </Section>
    </SettingsShell>
  );
}

function Json({ value }: { value: unknown }) {
  return (
    <pre
      // Scrolls sideways, so the keyboard has to reach it.
      tabIndex={0}
      className={`mt-1.5 overflow-x-auto rounded-lg border border-border-subtle bg-surface p-3 font-mono text-[0.8125rem] leading-5 text-text-secondary ${FOCUS_RING}`}
    >
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
