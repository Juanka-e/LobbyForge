import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ChannelNameSchema } from '@lobbyforge/core';
import {
  deleteChannel,
  getChannelById,
  listRolesBriefForServer,
  setChannelRoleOverrides,
  getServerById,
  isServerMember,
  logAction,
  updateChannel,
  type ChannelRow,
} from '@lobbyforge/db';
import { getDb } from '@/lib/db';
import { readGuestSession } from '@/lib/guest-session';
import { withApiSecurity } from '@/lib/security-headers';
import { CorePermission, authorizeChannelVisibility, authorizeServerPermission } from '@/lib/permissions';
import { refuseTimedOutActor } from '@/lib/actor-timeout';
import { publishChannelsChanged } from '@/lib/member-bus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PatchChannelSchema = z.object({
  name: ChannelNameSchema.optional(),
  topic: z.string().max(512).nullable().optional(),
  // Same bound as a role's position: an absurd value would only stretch
  // the shift `updateChannel` runs over the server's channels.
  position: z.number().int().min(0).max(1_000_000).optional(),
  /**
   * Role-gated visibility (0028): the ONLY roles that can see this
   * channel. [] clears every override (visible to all members again).
   * Roles are validated to belong to this server.
   */
  visibleToRoleIds: z.array(z.string().uuid()).max(64).optional(),
});

function getSessionSecret(): string {
  const secret = process.env.LOBBYFORGE_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('LOBBYFORGE_SESSION_SECRET must be set to at least 32 characters');
  }
  return secret;
}

function toJson(channel: ChannelRow): Record<string, unknown> {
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

interface RouteContext {
  params: Promise<{ id: string; channelId: string }>;
}

async function resolveSession(req: Request): Promise<
  | { ok: true; uid: string }
  | { ok: false; response: NextResponse }
> {
  const secret = getSessionSecret();
  const session = readGuestSession(req.headers.get('cookie'), secret);
  if (!session) {
    return { ok: false, response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };
  }
  if (!session.uid) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Guest user has no materialized user record', howToFix: 'Re-issue POST /api/auth/guest' },
        { status: 503 }
      ),
    };
  }
  return { ok: true, uid: session.uid };
}

async function loadAndAuthorize(
  serverId: string,
  channelId: string,
  userId: string,
  requireMembership: boolean,
  applyVisibility = false
): Promise<
  | { ok: true; channel: ChannelRow; isOwner: boolean; ownerUserId: string | null }
  | { ok: false; response: NextResponse }
> {
  if (!serverId || !channelId) {
    return { ok: false, response: NextResponse.json({ error: 'Server id and channel id are required' }, { status: 400 }) };
  }

  const server = await getServerById(getDb(), serverId);
  if (!server) {
    return { ok: false, response: NextResponse.json({ error: 'Server not found' }, { status: 404 }) };
  }

  const isOwner = server.ownerUserId === userId;
  if (requireMembership && !isOwner) {
    const member = await isServerMember(getDb(), userId, serverId);
    if (!member) {
      return { ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
    }
  }

  const channel = await getChannelById(getDb(), channelId);
  if (!channel) {
    return { ok: false, response: NextResponse.json({ error: 'Channel not found' }, { status: 404 }) };
  }
  if (channel.serverId !== serverId) {
    // The channel exists but doesn't belong to the URL's server — surface
    // 404 (not 403) so we don't leak that the channel exists at all.
    return { ok: false, response: NextResponse.json({ error: 'Channel not found' }, { status: 404 }) };
  }

  // 9th-audit: private-channel METADATA is confidential too — a plain
  // member who somehow knows a hidden channel's id must not read its
  // name/topic/pluginId. Same visibility policy as the channel LIST;
  // 404 (not 403) so existence never leaks.
  if (applyVisibility && !isOwner) {
    const visibility = await authorizeChannelVisibility(
      userId,
      serverId,
      channelId,
      server.ownerUserId ?? null
    );
    if (!visibility.ok) {
      return { ok: false, response: NextResponse.json({ error: 'Channel not found' }, { status: 404 }) };
    }
  }
  return { ok: true, channel, isOwner, ownerUserId: server.ownerUserId ?? null };
}

async function handleGet(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { id: serverId, channelId } = await ctx.params;

  const session = await resolveSession(req);
  if (!session.ok) return session.response;

  try {
    // 10th-audit: membership is REQUIRED on reads too (was false —
    // a non-member with the channel id read public-channel metadata).
    const access = await loadAndAuthorize(serverId, channelId, session.uid, true, true);
    if (!access.ok) return access.response;
    return NextResponse.json(
      { channel: toJson(access.channel) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: 'Failed to load channel' },
      { status: 500 }
    );
  }
}

async function handlePatch(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { id: serverId, channelId } = await ctx.params;

  const session = await resolveSession(req);
  if (!session.ok) return session.response;

  try {
    // 9th-audit fix: mutations need MEMBERSHIP + the real
    // MANAGE_CHANNELS permission — the old requireOwner gate 403'd
    // moderators who legitimately hold the permission.
    const access = await loadAndAuthorize(serverId, channelId, session.uid, true);
    if (!access.ok) return access.response;

    const auth = await authorizeServerPermission(session.uid, serverId, CorePermission.MANAGE_CHANNELS);
    if (!auth.ok) return auth.response;
    // A timed-out member edits no channels (lib/actor-timeout.ts).
    const timedOut = await refuseTimedOutActor(serverId, session.uid, access.ownerUserId);
    if (timedOut) return timedOut;

    let body: z.infer<typeof PatchChannelSchema>;
    try {
      const raw = await req.json();
      body = PatchChannelSchema.parse(raw);
    } catch {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }

    // Everything that can refuse the request runs BEFORE the first write:
    // a 400 used to arrive after the name / topic / position had already
    // been saved, so a "refused" edit was half applied.
    if (body.visibleToRoleIds !== undefined) {
      // Every referenced role must belong to this server — a foreign
      // role id would silently never match anyone.
      const serverRoles = await listRolesBriefForServer(getDb(), serverId);
      const known = new Set(serverRoles.map((r) => r.id));
      const unknown = body.visibleToRoleIds.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        return NextResponse.json(
          { error: 'visibleToRoleIds contains roles not in this server', unknown },
          { status: 400 }
        );
      }
    }

    const updated = await updateChannel(getDb(), channelId, {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.topic !== undefined ? { topic: body.topic } : {}),
      ...(body.position !== undefined ? { position: body.position } : {}),
    });

    if (body.visibleToRoleIds !== undefined) {
      await setChannelRoleOverrides(getDb(), channelId, body.visibleToRoleIds);
      if (body.visibleToRoleIds.length > 0) {
        // Bot API v2 §1.1: a private channel may only be granted to a bot
        // by someone who can manage channels — drop grants made by anyone
        // else (audited; the bots are told). Before the invalidation below,
        // so the bot streams recompute without them.
        const { dropGrantsAfterRestriction } = await import('@/lib/bots/channel-changes');
        await dropGrantsAfterRestriction({ serverId, ownerUserId: access.ownerUserId, channelId, actorUserId: session.uid });
      }
      // LF-SEC-003: a visibility change must re-check who may keep
      // live subscriptions on this channel.
      const { publishAccessInvalidation } = await import('@/lib/access-invalidation');
      publishAccessInvalidation({
        kind: 'channel-policy',
        serverId,
        channelId,
        reason: 'permissions_changed',
      });
      // beta-review: …and who may stay CONNECTED to its voice room.
      if (access.channel.type === 'voice' || access.channel.type === 'stage') {
        const { queueServerVoiceSync } = await import('@/lib/voice-moderation');
        queueServerVoiceSync(serverId, [channelId]);
      }
    }

    void logAction(getDb(), {
      serverId,
      actorUserId: session.uid,
      action: 'channel.update',
      targetType: 'channel',
      targetId: channelId,
      metadata: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.topic !== undefined ? { topic: body.topic } : {}),
        ...(body.position !== undefined ? { position: body.position } : {}),
        ...(body.visibleToRoleIds !== undefined
          ? { visibleToRoleIds: body.visibleToRoleIds }
          : {}),
      },
    }).catch((err) => console.error('[audit] channel.update failed:', (err as Error).message));
    // A new name, topic, place or audience: the open lobbies render again.
    publishChannelsChanged(serverId);
    return NextResponse.json(
      { channel: toJson(updated) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to update channel' },
      { status: 500 }
    );
  }
}

async function handleDelete(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { id: serverId, channelId } = await ctx.params;

  const session = await resolveSession(req);
  if (!session.ok) return session.response;

  try {
    const access = await loadAndAuthorize(serverId, channelId, session.uid, true);
    if (!access.ok) return access.response;

    const auth = await authorizeServerPermission(session.uid, serverId, CorePermission.MANAGE_CHANNELS);
    if (!auth.ok) return auth.response;
    // …nor deletes them.
    const timedOut = await refuseTimedOutActor(serverId, session.uid, access.ownerUserId);
    if (timedOut) return timedOut;

    // Bot API v2 §1.1: the bots granted this channel lose it with the
    // channel (the rows cascade) — read who they are first.
    const channelChanges = await import('@/lib/bots/channel-changes');
    const botIds = await channelChanges.listBotsGrantedChannel(channelId);
    await deleteChannel(getDb(), channelId);
    publishChannelsChanged(serverId);
    // A voice room ends with its channel: nobody stays connected to a room
    // that can no longer be seen, joined or moderated.
    if (access.channel.type === 'voice' || access.channel.type === 'stage') {
      const { queueCloseVoiceRoom } = await import('@/lib/voice-moderation');
      queueCloseVoiceRoom(serverId, channelId);
    }
    void logAction(getDb(), {
      serverId,
      actorUserId: session.uid,
      action: 'channel.delete',
      targetType: 'channel',
      targetId: channelId,
    }).catch((err) => console.error('[audit] channel.delete failed:', (err as Error).message));
    // A `selected` bot that just lost its last channel reaches nothing; tell
    // the gateway and the bots' endpoints, drop the fan-out cache.
    await channelChanges.afterChannelDeleted({ serverId, channelId, botIds, actorUserId: session.uid });
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json(
      { error: 'Failed to delete channel' },
      { status: 500 }
    );
  }
}

export const GET = withApiSecurity(handleGet, {
  allowedMethods: ['GET'],
  rateLimit: { identifier: 'channels-get-one', config: { windowMs: 60_000, maxRequests: 60 } },
});

export const PATCH = withApiSecurity(handlePatch, {
  allowedMethods: ['PATCH'],
  rateLimit: { identifier: 'channels-patch', config: { windowMs: 60_000, maxRequests: 30 } },
});

export const DELETE = withApiSecurity(handleDelete, {
  allowedMethods: ['DELETE'],
  rateLimit: { identifier: 'channels-delete', config: { windowMs: 60_000, maxRequests: 10 } },
});
