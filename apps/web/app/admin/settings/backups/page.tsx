import type { Metadata } from 'next';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import {
  loadBackupManifest,
  verifyBackupManifest,
  type BackupVerification,
} from '@/lib/backup-verifier';
import { getTranslator } from '@/lib/i18n/server';
import { relativeTime } from '@/lib/relative-time';
import SettingsShell from '@/app/SettingsShell';
import { CommandLine } from '@/components/ui/CommandLine';
import { Hint, Notice, PageHeader, Section, Stats } from '@/components/ui/Page';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('backups', 'adminSettings.backups.metaTitle');
}

/**
 * Backups are made on the server (`lfctl backup create`). The app can only
 * check one, and only when it is told where its manifest is; without that
 * the verifier would read the example file in the repo.
 */
export default async function BackupsSettingsPage() {
  const access = await requireAdminSection('backups');
  const t = await getTranslator();
  const source = process.env.LOBBYFORGE_BACKUP_MANIFEST;
  const verification = source ? await verify(source) : null;
  const dateFormat = new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'short' });
  const created = verification?.createdAt ? new Date(verification.createdAt) : null;

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <PageHeader title={t('adminSettings.backups.title')} description={t('adminSettings.backups.subtitle')} />

      {source ? (
        <Section title={t('adminSettings.backups.latestTitle')}>
          {verification ? (
            <>
              <Notice tone={verification.ok ? 'success' : 'danger'} className="mb-5">
                {verification.ok ? t('adminSettings.backups.verified') : t('adminSettings.backups.notVerified')}
              </Notice>
              <Stats
                items={[
                  {
                    label: t('adminSettings.backups.stat.created'),
                    value: created && !Number.isNaN(created.getTime()) ? dateFormat.format(created) : t('adminSettings.backups.invalidDate'),
                    hint: created && !Number.isNaN(created.getTime()) ? relativeTime(created, t.locale) : undefined,
                  },
                  { label: t('adminSettings.backups.stat.backupId'), value: verification.backupId ?? t('adminSettings.backups.none') },
                ]}
              />
              <h3 className="mb-1 mt-6 text-sm font-medium text-text-primary">{t('adminSettings.backups.checks.title')}</h3>
              <ul className="divide-y divide-border-subtle">
                {verification.checks.map((check) => (
                  <li key={check.id} className="flex items-start gap-2.5 py-2 text-sm text-text-secondary">
                    <span className={`material-symbols-outlined text-[20px] ${check.ok ? 'text-success' : 'text-danger'}`} aria-hidden>
                      {check.ok ? 'check_circle' : 'error'}
                    </span>
                    <span className="sr-only">{check.ok ? t('adminSettings.backups.checks.pass') : t('adminSettings.backups.checks.fail')}</span>
                    <span className="min-w-0 break-words" lang="en">
                      {check.message}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <Notice tone="danger">{t('adminSettings.backups.loadFailed', { path: source })}</Notice>
          )}
        </Section>
      ) : null}

      <Section title={t('adminSettings.backups.makeTitle')} description={t('adminSettings.backups.makeBody')}>
        <div className="grid max-w-2xl gap-4">
          <CommandLine command="node scripts/lfctl.mjs backup create" />
          <div>
            <h3 className="text-sm font-medium text-text-primary">{t('adminSettings.backups.notIncludedTitle')}</h3>
            <ul className="mt-1 list-disc pl-5 text-sm leading-6 text-text-secondary">
              <li>{t('adminSettings.backups.notIncluded.env', { file: '.env.prod' })}</li>
              <li>{t('adminSettings.backups.notIncluded.certificates')}</li>
            </ul>
          </div>
          {source ? null : <Hint>{t('adminSettings.backups.checkHint', { env: 'LOBBYFORGE_BACKUP_MANIFEST' })}</Hint>}
        </div>
      </Section>
    </SettingsShell>
  );
}

async function verify(source: string): Promise<BackupVerification | null> {
  try {
    const { manifest, baseDir } = await loadBackupManifest(source);
    return await verifyBackupManifest(manifest, { baseDir, requireFileExists: true });
  } catch {
    return null;
  }
}
