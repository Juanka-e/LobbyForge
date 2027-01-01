/**
 * The text channels of a community this viewer may READ — what search looks
 * through and what can be unread. The same rules as reading one channel
 * (`authorizeChannelMessageAccess`, operation `read`), for all of them at
 * once: membership, role-gated visibility, READ_MESSAGE_HISTORY.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { CorePermission, hasPermission } from '@lobbyforge/core';
import {
  getServerById,
  getUserPermissions,
  isServerMember,
  listChannelsForServer,
  listVisibleChannelsForMember,
  type ChannelRow,
} from '@lobbyforge/db';
import { getDb } from '@/lib/db';

const noStore = { 'Cache-Control': 'no-store' };

export const isGuid = (value: unknown): value is string => z.guid().safeParse(value).success;

export async function resolveReadableChannels(input: { userId: string; serverId: string }): Promise<
  | { ok: true; /** False: the viewer's roles may not read history, so `channels` is empty. */ mayRead: boolean; channels: ChannelRow[] }
  | { ok: false; response: NextResponse }
> {
  const { userId, serverId } = input;
  const db = getDb();
  const server = isGuid(serverId) ? await getServerById(db, serverId) : null;
  if (!server) {
    return { ok: false, response: NextResponse.json({ error: 'Server not found', code: 'server_not_found' }, { status: 404, headers: noStore }) };
  }
  const isOwner = server.ownerUserId === userId;
  if (!isOwner && !(await isServerMember(db, userId, serverId))) {
    return { ok: false, response: NextResponse.json({ error: 'Forbidden', code: 'not_a_member' }, { status: 403, headers: noStore }) };
  }
  const permissions = await getUserPermissions(db, userId, serverId);
  if (!isOwner && !hasPermission(permissions, CorePermission.READ_MESSAGE_HISTORY)) {
    return { ok: true, mayRead: false, channels: [] };
  }
  const seesAll = isOwner || hasPermission(permissions, CorePermission.MANAGE_CHANNELS);
  const channels = seesAll
    ? await listChannelsForServer(db, serverId)
    : await listVisibleChannelsForMember(db, serverId, userId);
  return { ok: true, mayRead: true, channels: channels.filter((channel) => channel.type !== 'voice' && channel.type !== 'stage') };
}
