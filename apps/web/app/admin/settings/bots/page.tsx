import type { Metadata } from 'next';
import { listBotAccessibleChannels, listBotsForServer } from '@lobbyforge/db';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { getDb } from '@/lib/db';
import { toBotJson, type BotJson } from '@/lib/bots/admin';
import SettingsShell from '@/app/SettingsShell';
import NoCommunity from '@/app/admin/NoCommunity';
import BotsClient from './BotsClient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('bots', 'bots.metaTitle');
}

/**
 * Community Settings → Bots: the built-in Welcome and Moderation bots and
 * the server's custom (Bot API) bots. Same shape as the other settings
 * pages: the viewer's first community, loaded server-side; every change
 * goes through the guarded `/api/servers/{id}/bots` routes, which need
 * Manage Community — so does this page.
 */
export default async function BotsSettingsPage() {
  const access = await requireAdminSection('bots');
  const server = access.server;
  if (!server) return <NoCommunity titleKey="bots.title" sections={access.sections} />;
  const data = await load(server.id).catch(() => null);

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <BotsClient
        serverId={server.id}
        serverName={server.name}
        initialBots={data?.bots ?? []}
        channels={data?.channels ?? []}
        loadFailed={data === null}
        canMutate={Boolean(access.sessionUserId)}
      />
    </SettingsShell>
  );
}

async function load(serverId: string): Promise<{ bots: BotJson[]; channels: Array<{ id: string; name: string }> }> {
  const db = getDb();
  const [rows, open] = await Promise.all([listBotsForServer(db, serverId), listBotAccessibleChannels(db, serverId)]);
  return {
    bots: rows.map((row) => toBotJson(row, { includeSettings: true })),
    channels: open.map((channel) => ({ id: channel.id, name: channel.name })),
  };
}
