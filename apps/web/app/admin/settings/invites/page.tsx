import type { Metadata } from 'next';
import { inArray } from 'drizzle-orm';
import { listInvitesForServer, users } from '@lobbyforge/db';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { getDb } from '@/lib/db';
import SettingsShell from '@/app/SettingsShell';
import NoCommunity from '@/app/admin/NoCommunity';
import InvitesClient, { type InviteView } from './InvitesClient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('invites', 'adminSettings.invites.metaTitle');
}

/**
 * Every invite of the community, with revoke — Manage Community, as the
 * invites API requires for listing and revoking other people's invites.
 */
export default async function InvitesSettingsPage() {
  const access = await requireAdminSection('invites');
  if (!access.server) return <NoCommunity titleKey="adminSettings.invites.title" sections={access.sections} />;
  const invites = await load(access.server.id).catch(() => null);

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <InvitesClient serverId={access.server.id} initialInvites={invites ?? []} loadFailed={invites === null} />
    </SettingsShell>
  );
}

async function load(serverId: string): Promise<InviteView[]> {
  const db = getDb();
  const rows = await listInvitesForServer(db, serverId);
  const creatorIds = Array.from(new Set(rows.map((row) => row.createdBy).filter((value): value is string => Boolean(value))));
  const creators =
    creatorIds.length > 0
      ? await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, creatorIds))
      : [];
  const names = new Map(creators.map((row) => [row.id, row.name]));
  return rows.map((row) => ({
    id: row.id,
    serverId: row.serverId,
    createdBy: row.createdBy,
    creatorName: row.createdBy ? (names.get(row.createdBy) ?? null) : null,
    code: row.code,
    maxUses: row.maxUses,
    currentUses: row.currentUses,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }));
}
