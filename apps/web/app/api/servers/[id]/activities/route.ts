import { NextResponse } from 'next/server';
import { getServerById, isServerMember, listOpenGameSessionsForServer } from '@lobbyforge/db';
import { requireMaterializedSession } from '@/lib/api-auth';
import { getDb } from '@/lib/db';
import { resolveVisibleChannelIds } from '@/lib/presence-view';
import { withApiSecurity } from '@/lib/security-headers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { 'Cache-Control': 'no-store' };

function notFound(): NextResponse {
  return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
}

/**
 * GET /api/servers/{id}/activities — which app is running in which room,
 * for the lobby's live strip. Ids only, never state, and only rooms this
 * viewer can see. Owner or current member; one 404 otherwise.
 */
async function handleGet(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const session = requireMaterializedSession(req);
  if (!session.ok) return session.response;
  const viewerId = session.session.uid;
  const { id: serverId } = await ctx.params;
  if (!ID_PATTERN.test(serverId ?? '')) return notFound();

  const db = getDb();
  const server = await getServerById(db, serverId);
  if (!server) return notFound();
  if (server.ownerUserId !== viewerId && !(await isServerMember(db, viewerId, serverId))) return notFound();

  const [open, visible] = await Promise.all([
    listOpenGameSessionsForServer(db, serverId),
    resolveVisibleChannelIds(serverId, viewerId, server.ownerUserId),
  ]);
  return NextResponse.json(
    { activities: visible ? open.filter((session) => visible.has(session.channelId)) : open },
    { headers: NO_STORE }
  );
}

export const GET = withApiSecurity(handleGet, {
  allowedMethods: ['GET'],
  rateLimit: { identifier: 'server-activities', config: { windowMs: 60_000, maxRequests: 120 } },
});
