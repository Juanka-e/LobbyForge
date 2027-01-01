import type { Metadata } from 'next';
import {
  getAllChannelRoleOverridesForServer,
  listChannelsForServer,
  listRolesBriefForServer,
  type ChannelRow,
} from '@lobbyforge/db';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { getDb } from '@/lib/db';
import SettingsShell from '@/app/SettingsShell';
import NoCommunity from '@/app/admin/NoCommunity';
import ChannelsClient, { type ChannelView, type RoleBrief } from './ChannelsClient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('channels', 'adminSettings.channels.metaTitle');
}

export default async function ChannelsSettingsPage() {
  const access = await requireAdminSection('channels');
  if (!access.server) return <NoCommunity titleKey="adminSettings.channels.title" sections={access.sections} />;
  const serverId = access.server.id;
  const data = await load(serverId).catch(() => null);

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <ChannelsClient
        serverId={serverId}
        initialChannels={data?.channels ?? []}
        roles={data?.roles ?? []}
        loadFailed={data === null}
      />
    </SettingsShell>
  );
}

/** The channels, each with the roles it is limited to, and the roles to choose from. */
async function load(serverId: string): Promise<{ channels: ChannelView[]; roles: RoleBrief[] }> {
  const db = getDb();
  const [channels, roles, overrides] = await Promise.all([
    listChannelsForServer(db, serverId, { limit: 200 }),
    listRolesBriefForServer(db, serverId),
    getAllChannelRoleOverridesForServer(db, serverId),
  ]);
  const byChannel = new Map<string, string[]>();
  for (const row of overrides) byChannel.set(row.channelId, [...(byChannel.get(row.channelId) ?? []), row.roleId]);
  return {
    channels: channels.map((channel) => ({ ...toChannelView(channel), visibleToRoleIds: byChannel.get(channel.id) ?? [] })),
    roles,
  };
}

function toChannelView(channel: ChannelRow): ChannelView {
  return {
    id: channel.id,
    serverId: channel.serverId,
    name: channel.name,
    type: channel.type,
    position: channel.position,
    pluginId: channel.pluginId,
    topic: channel.topic,
    createdAt: channel.createdAt.toISOString(),
  };
}
