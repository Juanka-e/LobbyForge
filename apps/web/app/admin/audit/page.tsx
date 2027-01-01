import type { Metadata } from 'next';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { loadAuditEntries } from '@/lib/audit-log-view';
import { getDb } from '@/lib/db';
import SettingsShell from '@/app/SettingsShell';
import NoCommunity from '@/app/admin/NoCommunity';
import AuditClient from './AuditClient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('audit', 'admin.audit.metaTitle');
}

/**
 * Community Settings -> Audit Log.
 *
 * The audit log is append-only. Filtering and CSV export happen client-side
 * from the rows this authorized server component already loaded, avoiding an
 * extra export endpoint while the route permission model is still maturing.
 * Actor and target names, and the names of channels the viewer may see,
 * are resolved here (lib/audit-log-view.ts) so moderators read "who" and
 * "where" instead of raw ids.
 */
export default async function AuditLogPage() {
  // View Audit Log, as GET /api/servers/{id}/audit-logs requires.
  const access = await requireAdminSection('audit');
  if (!access.server || !access.userId) return <NoCommunity titleKey="admin.audit.title" sections={access.sections} />;
  // Chat and games log too: 100 rows could be one busy evening, with the
  // bans and role changes an administrator looks for already out of reach.
  const entries = await loadAuditEntries(getDb(), {
    serverId: access.server.id,
    ownerUserId: access.server.ownerUserId,
    viewerUserId: access.userId,
    limit: 200,
  }).catch(() => null);

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <AuditClient entries={entries ?? []} loadFailed={entries === null} />
    </SettingsShell>
  );
}
