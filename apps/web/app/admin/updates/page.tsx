import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { getEffectiveInstanceMaintenance, listSystemUpdateRuns } from '@lobbyforge/db';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { getDb } from '@/lib/db';
import type { Translator } from '@/lib/i18n/core';
import { getTranslator } from '@/lib/i18n/server';
import { buildUpdatePlan, loadReleaseManifest } from '@/lib/update-planner';
import SettingsShell from '@/app/SettingsShell';
import { CommandLine } from '@/components/ui/CommandLine';
import { Badge, Notice, PageHeader, Section } from '@/components/ui/Page';
import { FOCUS_RING } from '@/components/ui/styles';
import MaintenanceCard from './MaintenanceCard';
import UpdateControls from './UpdateControls';
import { runAction, runStatus } from './run-labels';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SIGNATURE_LABEL_KEYS: Record<string, string> = {
  valid: 'admin.updates.signature.valid',
  invalid: 'admin.updates.signature.invalid',
  missing: 'admin.updates.signature.missing',
  not_configured: 'admin.updates.signature.not_configured',
};

/** Plan step titles by step id (`lib/update-planner.ts`); unknown ids keep the planner's title. */
const STEP_TITLE_KEYS: Record<string, string> = {
  'preflight-doctor': 'admin.updates.step.preflight-doctor',
  backup: 'admin.updates.step.backup',
  'pull-images': 'admin.updates.step.pull-images',
  'migration-dry-run': 'admin.updates.step.migration-dry-run',
  'apply-migrations': 'admin.updates.step.apply-migrations',
  'recreate-services': 'admin.updates.step.recreate-services',
  'health-check': 'admin.updates.step.health-check',
};

/** A label for an enum value, or the value itself when it has none. */
function labelFor(t: Translator, keys: Record<string, string>, value: string): string {
  const key = keys[value];
  return key ? t(key) : value;
}

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('updates', 'admin.updates.title');
}

export default async function UpdatesPage() {
  const access = await requireAdminSection('updates');
  const t = await getTranslator();

  // Without a release manifest of its own the planner falls back to the
  // example file in the repo, whose versions mean nothing: say how updates
  // are done instead of showing them.
  const configured = Boolean(process.env.LOBBYFORGE_RELEASE_MANIFEST ?? process.env.LOBBYFORGE_RELEASE_MANIFEST_URL);
  const plan = configured ? await loadReleaseManifest().then((manifest) => buildUpdatePlan(manifest)).catch(() => null) : null;
  const [maintenance, history] = await Promise.all([
    getEffectiveInstanceMaintenance(getDb()).catch(() => null),
    listSystemUpdateRuns(getDb(), { limit: 8 }).catch(() => null),
  ]);
  const version = process.env.LOBBYFORGE_VERSION ?? plan?.currentVersion ?? null;
  const dateFormat = new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <PageHeader
        title={t('admin.updates.title')}
        description={version ? t('admin.updates.currentVersion', { version }) : t('admin.updates.subtitle')}
      />

      {plan ? (
        <Section
          title={
            <span className="flex flex-wrap items-center gap-2">
              {plan.updateAvailable ? t('admin.updates.availableTitle', { version: plan.latestVersion }) : t('admin.updates.upToDate')}
              {plan.updateAvailable && plan.majorUpgrade ? <Badge tone="warning">{t('admin.updates.badge.major')}</Badge> : null}
            </span>
          }
          description={t('admin.updates.channelLine', {
            channel: String(plan.channel),
            signature: labelFor(t, SIGNATURE_LABEL_KEYS, plan.signature.status),
          })}
        >
          {plan.currentSupported ? null : (
            <Notice tone="warning" className="mb-4">
              {t('admin.updates.unsupported')}
            </Notice>
          )}
          {plan.releaseNotes ? (
            <p className="mb-5 max-w-2xl whitespace-pre-wrap text-sm leading-6 text-text-primary">{plan.releaseNotes}</p>
          ) : null}
          <UpdateControls
            majorUpgrade={plan.majorUpgrade}
            maintenanceMode={maintenance?.maintenanceMode ?? false}
            signatureVerified={plan.signature.verified}
            executionEnabled={process.env.LOBBYFORGE_UPDATE_EXECUTION_ENABLED === 'true'}
          />
          <details className="mt-5">
            <summary className={`w-fit cursor-pointer rounded-sm text-sm font-medium text-text-secondary hover:text-text-primary ${FOCUS_RING}`}>
              {t('admin.updates.planTitle')}
            </summary>
            <ol className="mt-3 grid list-decimal gap-3 pl-5">
              {plan.steps.map((step) => (
                <li key={step.id} className="text-sm text-text-primary">
                  {STEP_TITLE_KEYS[step.id] ? t(STEP_TITLE_KEYS[step.id]!) : step.title}
                  <code className="mt-0.5 block break-all font-mono text-[0.8125rem] leading-5 text-text-muted">{step.command}</code>
                </li>
              ))}
            </ol>
          </details>
        </Section>
      ) : (
        <Section title={t('admin.updates.byHandTitle')} description={t('admin.updates.byHandBody')}>
          {configured ? (
            <Notice tone="danger" className="mb-4">
              {t('admin.updates.manifestFailed')}
            </Notice>
          ) : null}
          <div className="grid max-w-2xl gap-4">
            <div>
              <p className="mb-1.5 text-sm text-text-secondary">{t('admin.updates.byHandCheck')}</p>
              <CommandLine command="node scripts/lfctl.mjs update check" />
            </div>
            <div>
              <p className="mb-1.5 text-sm text-text-secondary">{t('admin.updates.byHandApply')}</p>
              <CommandLine command="node scripts/lfctl.mjs update apply --yes" />
            </div>
          </div>
        </Section>
      )}

      {maintenance ? (
        <MaintenanceCard initialEnabled={maintenance.maintenanceMode} initialMessage={maintenance.maintenanceMessage} />
      ) : (
        <Section title={t('admin.updates.maintenanceTitle')}>
          <Notice tone="danger">{t('admin.updates.maintenanceUnavailable')}</Notice>
        </Section>
      )}

      {history === null || history.length > 0 || plan ? (
        <Section title={t('admin.updates.recentRuns')}>
          {history === null ? (
            <Notice tone="danger">{t('admin.updates.historyUnavailable')}</Notice>
          ) : history.length === 0 ? (
            <p className="text-sm text-text-muted">{t('admin.updates.noRuns')}</p>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {history.map((run) => {
                const status = runStatus(t, run.status);
                return (
                  <li key={run.id}>
                    <Link
                      href={`/admin/updates/${run.id}` as Route}
                      className={`-mx-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-2.5 transition-colors duration-150 hover:bg-surface-container ${FOCUS_RING}`}
                    >
                      <Badge tone={status.tone}>{status.label}</Badge>
                      <span className="min-w-0 flex-1 text-sm text-text-primary">
                        {runAction(t, run.action)}
                        <span className="text-text-muted">
                          {' · '}
                          {t('admin.updates.run.versionRange', { from: run.fromVersion, to: run.toVersion })}
                        </span>
                      </span>
                      <time dateTime={run.startedAt.toISOString()} className="text-[0.8125rem] text-text-muted">
                        {dateFormat.format(run.startedAt)}
                      </time>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      ) : null}
    </SettingsShell>
  );
}
