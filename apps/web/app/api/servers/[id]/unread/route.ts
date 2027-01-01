/**
 * GET /api/servers/{id}/unread — how many messages the caller has not read
 * in each text channel they may read, and how many of those address them
 * (docs/MESSAGES.md "Unread"). Every readable channel is listed, with zeros
 * where there is nothing, so a client can replace what it shows. Counts
 * stop at `UNREAD_COUNT_CAP`.
 */
import { NextResponse } from 'next/server';
import { listChannelUnread } from '@lobbyforge/db';
import { requireMaterializedSession } from '@/lib/api-auth';
import { sweepUnpostedAttachments } from '@/lib/chat-attachments';
import { getDb } from '@/lib/db';
import { resolveReadableChannels } from '@/lib/readable-channels';
import { withApiSecurity } from '@/lib/security-headers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function handleGet(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const session = requireMaterializedSession(req);
  if (!session.ok) return session.response;
  const userId = session.session.uid;
  const { id: serverId } = await ctx.params;
  try {
    const readable = await resolveReadableChannels({ userId, serverId });
    if (!readable.ok) return readable.response;
    sweepUnpostedAttachments();
    const channels = await listChannelUnread(getDb(), {
      serverId,
      userId,
      channelIds: readable.channels.map((channel) => channel.id),
    });
    return NextResponse.json({ channels }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Failed to count unread messages' }, { status: 500 });
  }
}

export const GET = withApiSecurity(handleGet, {
  allowedMethods: ['GET'],
  // A busy community signals every 3 s, and several people can share an address.
  rateLimit: { identifier: 'unread', config: { windowMs: 60_000, maxRequests: 240 } },
});
