/**
 * POST /api/servers/{id}/channels/{channelId}/read — the caller has read the
 * channel up to now (docs/MESSAGES.md "Unread").
 */
import { NextResponse } from 'next/server';
import { markChannelRead } from '@lobbyforge/db';
import { requireMaterializedSession } from '@/lib/api-auth';
import { getDb } from '@/lib/db';
import { authorizeChannelMessageAccess } from '@/lib/message-authorization';
import { isGuid } from '@/lib/readable-channels';
import { withApiSecurity } from '@/lib/security-headers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

async function handlePost(req: Request, ctx: { params: Promise<{ id: string; channelId: string }> }): Promise<NextResponse> {
  const { id: serverId, channelId } = await ctx.params;
  const session = requireMaterializedSession(req);
  if (!session.ok) return session.response;
  if (!isGuid(serverId) || !isGuid(channelId)) {
    return NextResponse.json({ error: 'Channel not found', code: 'channel_not_found' }, { status: 404, headers: noStore });
  }
  try {
    const userId = session.session.uid;
    const access = await authorizeChannelMessageAccess({ userId, serverId, channelId, operation: 'read' });
    if (!access.ok) return access.response;
    await markChannelRead(getDb(), { userId, channelId });
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: 'Failed to mark the channel read' }, { status: 500 });
  }
}

export const POST = withApiSecurity(handlePost, {
  allowedMethods: ['POST'],
  maxBodyBytes: 1024,
  rateLimit: { identifier: 'channel-read', config: { windowMs: 60_000, maxRequests: 240 }, per: 'person' },
});
