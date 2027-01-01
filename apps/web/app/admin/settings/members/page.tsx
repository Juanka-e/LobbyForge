import type { Metadata } from 'next';
import { CorePermission, hasPermission } from '@lobbyforge/core';
import {
  listMembersForServer,
  listMemberSummariesForServer,
  listRolesForServer,
  listUserEmailVerification,
} from '@lobbyforge/db';
import { adminPageMetadata, requireAdminSection, type AdminAccess } from '@/lib/admin-access';
import { getDb } from '@/lib/db';
import { canReviewJoinRequests } from '@/lib/join-requests';
import SettingsShell from '@/app/SettingsShell';
import NoCommunity from '@/app/admin/NoCommunity';
import MembersClient, { type MemberCapabilities, type MemberView, type RoleOption } from './MembersClient';
import { projectMemberProfile } from '@/lib/profile-privacy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('members', 'adminSettings.members.metaTitle');
}

/**
 * What this viewer may do here — the same rules the routes behind each
 * action apply, so no control is drawn that would only be refused.
 * Marking an email verified is an instance-admin route.
 */
function capabilitiesFor(access: AdminAccess): MemberCapabilities {
  if (access.instanceAdmin) {
    return { setRoles: true, kick: true, ban: true, reviewJoinRequests: true, verifyEmail: true };
  }
  const can = (permission: CorePermission) => hasPermission(access.permissions, permission);
  return {
    setRoles: can(CorePermission.MANAGE_ROLES),
    kick: can(CorePermission.KICK_MEMBERS),
    ban: can(CorePermission.BAN_MEMBERS),
    reviewJoinRequests: canReviewJoinRequests(access.permissions),
    verifyEmail: false,
  };
}

export default async function MembersSettingsPage() {
  const access = await requireAdminSection('members');
  const capabilities = capabilitiesFor(access);
  if (!access.server) return <NoCommunity titleKey="adminSettings.members.title" sections={access.sections} />;
  const data = await load(access.server.id, access.userId, capabilities.verifyEmail).catch(() => null);

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <MembersClient
        serverId={access.server.id}
        currentUserId={access.userId}
        ownerUserId={access.server.ownerUserId}
        members={data?.members ?? []}
        roles={data?.roles ?? []}
        loadFailed={data === null}
        capabilities={capabilities}
      />
    </SettingsShell>
  );
}

async function load(
  serverId: string,
  viewerId: string | null,
  withEmailState: boolean
): Promise<{ members: MemberView[]; roles: RoleOption[] }> {
  const db = getDb();
  const [rows, roleRows, memberRoles] = await Promise.all([
    listMemberSummariesForServer(db, serverId),
    listRolesForServer(db, serverId),
    listMembersForServer(db, serverId),
  ]);
  const roleIdsByUser = new Map(memberRoles.map((row) => [row.userId, row.roleIds]));
  // EMAIL.md §5: each member's verification state (never the address),
  // for the instance admin who can act on it — the members API gives
  // moderators no such field. Optional: a database without migration
  // 0046 still lists members.
  const emailStates = new Map(
    (withEmailState ? await listUserEmailVerification(db, rows.map((row) => row.userId)).catch(() => []) : []).map(
      (state) =>
        [
          state.userId,
          state.isGuest || !state.hasEmail ? 'none' : state.emailVerifiedAt ? 'verified' : 'unverified',
        ] as const
    )
  );
  return {
    roles: roleRows
      .slice()
      .sort((a, b) => b.position - a.position)
      .map(({ id, name, color, position, permissions }) => ({ id, name, color, position, permissions })),
    members: rows.map((row) => ({
      userId: row.userId,
      displayName: row.displayName,
      globalDisplayName: row.globalDisplayName,
      nickname: row.nickname,
      username: row.username,
      // security-review FILE-001 / AUTHZ-005: short image URL, and only
      // when the member's profile visibility allows it — admins get no
      // bypass (same as presence privacy); the name always shows.
      avatarUrl: projectMemberProfile(row, viewerId).avatarUrl,
      isGuest: row.isGuest,
      roleName: row.roleName,
      roleColor: row.roleColor,
      roleIds: roleIdsByUser.get(row.userId) ?? [],
      joinedAt: row.joinedAt.toISOString(),
      emailState: emailStates.get(row.userId),
    })),
  };
}
