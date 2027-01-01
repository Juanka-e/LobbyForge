import type { Metadata } from 'next';
import Link from 'next/link';
import {
  getInstanceSetupStatus,
  getUserById,
  listAuditLogsForServer,
  listChannelsForServer,
  listInvitesForServer,
  listMembersForServer,
} from '@lobbyforge/db';
import SettingsShell from '@/app/SettingsShell';
import { EmptyState, Notice, PageHeader, Section, Stats } from '@/components/ui/Page';
import { buttonClass } from '@/components/ui/styles';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { auditActionLabelKey } from '@/lib/audit-action-labels';
import { getDb } from '@/lib/db';
import { getDefaultLocaleAdminView } from '@/lib/i18n/instance-default';
import { getTranslator } from '@/lib/i18n/server';
import { relativeTime } from '@/lib/relative-time';
import DefaultLanguageCard from './DefaultLanguageCard';
import InstanceLogoCard from './InstanceLogoCard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('overview', 'adminSettings.overview.metaTitle');
}

/** The newest administrative actions, with the name of whoever did each (null: the system, or someone who left). */
async function recentActions(serverId: string) {
  const db = getDb();
  // Chat and games are logged too, and would push every setting change off a short list.
  const rows = (await listAuditLogsForServer(db, serverId, { limit: 200 }))
    .filter((row) => !/^(message|activity)\./.test(row.action))
    .slice(0, 6);
  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      action: row.action,
      createdAt: row.createdAt,
      hasActor: row.actorUserId !== null,
      actor: row.actorUserId ? ((await getUserById(db, row.actorUserId))?.displayName ?? null) : null,
    }))
  );
}

/**
 * Community Settings → Overview: what this community is called and looks
 * like, its size, and what administrators did last.
 *
 * Instance admin only (it carries the instance logo and the default
 * language); anyone else gets a 404 from the guard (lib/admin-access.ts).
 */
export default async function CommunitySettingsOverviewPage() {
  const access = await requireAdminSection('overview');
  const t = await getTranslator();
  const db = getDb();
  const [setup, language] = await Promise.all([getInstanceSetupStatus(db), getDefaultLocaleAdminView({ fresh: true })]);
  const serverId = access.server?.id;

  const summary = await (async () => {
    if (!serverId) return null;
    const [members, channels, invites, owner] = await Promise.all([
      listMembersForServer(db, serverId),
      listChannelsForServer(db, serverId, { limit: 100 }),
      listInvitesForServer(db, serverId),
      setup.ownerUserId ? getUserById(db, setup.ownerUserId) : null,
    ]);
    return { members, channels, invites, owner, recent: await recentActions(serverId) };
  })().catch(() => null);

  const count = (type: string) => summary?.channels.filter((channel) => channel.type === type).length ?? 0;

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <PageHeader
        title={t('adminSettings.overview.title')}
        description={access.server?.name ?? setup.instanceName}
        actions={
          <Link href="/admin/settings/invites" className={buttonClass('primary', 'sm')}>
            <span className="material-symbols-outlined text-[18px]" aria-hidden>
              person_add
            </span>
            {t('adminSettings.overview.action.inviteTitle')}
          </Link>
        }
      />

      {summary ? (
        <div className="mb-9">
          <Stats
            items={[
              { label: t('adminSettings.overview.stat.members'), value: summary.members.length.toLocaleString(t.locale) },
              { label: t('adminSettings.overview.stat.textChannels'), value: count('text').toLocaleString(t.locale) },
              { label: t('adminSettings.overview.stat.voiceChannels'), value: count('voice').toLocaleString(t.locale) },
              { label: t('adminSettings.overview.stat.invites'), value: summary.invites.length.toLocaleString(t.locale) },
              { label: t('adminSettings.overview.stat.owner'), value: summary.owner?.displayName ?? '—' },
            ]}
          />
        </div>
      ) : serverId ? (
        <Notice tone="danger" className="mb-9">
          {t('adminSettings.overview.loadFailed')}
        </Notice>
      ) : null}

      <InstanceLogoCard initialLogoUrl={setup.instanceLogoUrl} />
      <DefaultLanguageCard initial={language} />

      <Section
        title={t('adminSettings.overview.recentActivity')}
        actions={
          access.sections.includes('audit') ? (
            <Link href="/admin/audit" className={buttonClass('ghost', 'sm')}>
              {t('adminSettings.overview.action.auditTitle')}
            </Link>
          ) : null
        }
      >
        {summary && summary.recent.length > 0 ? (
          <ul className="divide-y divide-border-subtle">
            {summary.recent.map((row) => {
              const labelKey = auditActionLabelKey(row.action);
              return (
                <li key={row.id} className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
                  <p className="min-w-0 text-text-secondary">
                    <span className="font-medium text-text-primary">
                      {row.actor ?? t(row.hasActor ? 'adminSettings.overview.formerMember' : 'adminSettings.overview.system')}
                    </span>
                    {' · '}
                    {labelKey ? t(labelKey) : row.action}
                  </p>
                  <time
                    dateTime={row.createdAt.toISOString()}
                    className="flex-none text-[0.8125rem] tabular-nums text-text-muted"
                  >
                    {relativeTime(row.createdAt, t.locale)}
                  </time>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState icon="history" title={t('adminSettings.overview.recentEmpty')} />
        )}
      </Section>
    </SettingsShell>
  );
}
