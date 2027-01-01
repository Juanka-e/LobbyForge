import type { Metadata } from 'next';
import { countRoleHolders, listRolesForServer, type RoleRow } from '@lobbyforge/db';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { getDb } from '@/lib/db';
import SettingsShell from '@/app/SettingsShell';
import NoCommunity from '@/app/admin/NoCommunity';
import RolesClient, { type RoleView } from './RolesClient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('roles', 'adminSettings.roles.metaTitle');
}

interface RoleWithCount extends RoleRow {
  memberCount: number;
}

export default async function RolesSettingsPage() {
  const access = await requireAdminSection('roles');
  if (!access.server) return <NoCommunity titleKey="adminSettings.roles.title" sections={access.sections} />;
  const serverId = access.server.id;
  const roles = await loadRoles(serverId).catch(() => null);

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <RolesClient serverId={serverId} initialRoles={(roles ?? []).map(toRoleView)} loadFailed={roles === null} />
    </SettingsShell>
  );
}

async function loadRoles(serverId: string): Promise<RoleWithCount[]> {
  const db = getDb();
  // Each holder once (the display role sits in both role columns).
  const [roles, counts] = await Promise.all([listRolesForServer(db, serverId), countRoleHolders(db, serverId)]);
  return roles.map((role) => ({ ...role, memberCount: counts.get(role.id) ?? 0 }));
}

function toRoleView(role: RoleWithCount): RoleView {
  return {
    id: role.id,
    serverId: role.serverId,
    name: role.name,
    color: role.color,
    icon: role.icon,
    displaySeparately: role.displaySeparately,
    position: role.position,
    permissions: role.permissions,
    memberCount: role.memberCount,
    createdAt: role.createdAt.toISOString(),
  };
}
