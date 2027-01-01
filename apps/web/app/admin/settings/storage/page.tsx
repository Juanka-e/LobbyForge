import type { Metadata } from 'next';
import { sql } from 'drizzle-orm';
import { attachments, getInstanceStoredImageBytes, USER_IMAGE_QUOTA_BYTES } from '@lobbyforge/db';
import SettingsShell from '@/app/SettingsShell';
import { EmptyState, Hint, Notice, PageHeader, Row, Rows, Section, Stats } from '@/components/ui/Page';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { formatByteSize } from '@/lib/byte-size';
import { getDb } from '@/lib/db';
import { getTranslator } from '@/lib/i18n/server';
import { UPLOAD_BYTES_PER_ADDRESS } from '@/lib/upload-budget';
import { chatImageQuotaBytes } from '@/lib/upload-quota';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('storage', 'adminSettings.storage.metaTitle');
}

interface UsageRow {
  labelKey: string;
  icon: string;
  bytes: number;
}

/**
 * What the database keeps for pictures: images in chat, photos and
 * banners, and the community's own. `attachmentCount` is the number of
 * images posted or waiting in a composer.
 */
async function loadUsage(): Promise<{ total: number; attachmentCount: number; rows: UsageRow[] }> {
  const db = getDb();
  const [[chat], stored] = await Promise.all([
    db.select({ count: sql<number>`COUNT(*)::int` }).from(attachments),
    getInstanceStoredImageBytes(db),
  ]);
  return {
    total: stored.totalBytes,
    attachmentCount: Number(chat?.count ?? 0),
    rows: [
      { labelKey: 'adminSettings.storage.kind.chat', icon: 'image', bytes: stored.attachmentBytes },
      { labelKey: 'adminSettings.storage.kind.profiles', icon: 'account_circle', bytes: stored.userBytes },
      { labelKey: 'adminSettings.storage.kind.community', icon: 'groups', bytes: stored.serverBytes + stored.logoBytes },
    ],
  };
}

/** Community Settings → Storage: how much is stored, for what, and the limits that hold. Read-only. */
export default async function StorageSettingsPage() {
  // Instance-wide data: the instance admin alone (lib/admin-access.ts).
  const access = await requireAdminSection('storage');
  const t = await getTranslator();
  const usage = await loadUsage().catch(() => null);
  const size = (bytes: number) => formatByteSize(bytes, t.locale);

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <PageHeader title={t('adminSettings.storage.title')} description={t('adminSettings.storage.subtitle')} />
      {usage ? (
        <div className="mb-9">
          <Stats
            items={[
              { label: t('adminSettings.storage.used'), value: size(usage.total) },
              { label: t('adminSettings.storage.chatImages'), value: usage.attachmentCount.toLocaleString(t.locale) },
            ]}
          />
        </div>
      ) : (
        <Notice tone="danger" className="mb-9">
          {t('adminSettings.storage.loadError')}
        </Notice>
      )}

      {usage ? (
        <Section title={t('adminSettings.storage.byType')}>
          {usage.total === 0 ? (
            <EmptyState icon="cloud_upload" title={t('adminSettings.storage.empty')} />
          ) : (
            <ul className="divide-y divide-border-subtle">
              {usage.rows.map((row) => (
                <li key={row.labelKey} className="flex items-center gap-4 py-3">
                  <span className="material-symbols-outlined text-[20px] text-text-muted" aria-hidden>
                    {row.icon}
                  </span>
                  <span className="w-40 min-w-0 flex-none text-sm font-medium text-text-primary">{t(row.labelKey)}</span>
                  <span aria-hidden className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-container">
                    <span
                      className="block h-full rounded-full bg-primary"
                      style={{ width: `${usage.total > 0 ? (row.bytes / usage.total) * 100 : 0}%` }}
                    />
                  </span>
                  <span className="w-20 flex-none text-right text-sm tabular-nums text-text-secondary">{size(row.bytes)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}

      <Section title={t('adminSettings.storage.limits')} description={t('adminSettings.storage.limitsHint')}>
        <Rows>
          <Row
            label={t('adminSettings.storage.limit.account')}
            hint={t('adminSettings.storage.limit.accountHint')}
            control={<span className="text-sm tabular-nums text-text-primary">{size(USER_IMAGE_QUOTA_BYTES)}</span>}
          />
          <Row
            label={t('adminSettings.storage.limit.chat')}
            hint={t('adminSettings.storage.limit.chatHint')}
            control={<span className="text-sm tabular-nums text-text-primary">{size(chatImageQuotaBytes())}</span>}
          />
          <Row
            label={t('adminSettings.storage.limit.daily')}
            hint={t('adminSettings.storage.limit.dailyHint')}
            control={<span className="text-sm tabular-nums text-text-primary">{size(UPLOAD_BYTES_PER_ADDRESS)}</span>}
          />
        </Rows>
        <Hint className="mt-5">{t('adminSettings.storage.footer')}</Hint>
      </Section>
    </SettingsShell>
  );
}
