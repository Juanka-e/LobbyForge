import { NextResponse } from 'next/server';
import { getServerById, isServerMember } from '@lobbyforge/db';
import { requireMaterializedSession } from '@/lib/api-auth';
import { getDb } from '@/lib/db';
import { readLobbyVersion } from '@/lib/member-bus';
import { withApiSecurity } from '@/lib/security-headers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function notFound(): NextResponse {
  return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * GET /api/servers/{id}/lobby-version — how many times the community's
 * lobby structure (channels, apps, roles) has changed (docs/REALTIME.md
 * "Lobby structure"). The lobby asks once its live topic is confirmed: a
 * number other than the one its page render read means a change it never
 * heard about, and it renders again. A count and nothing else.
 *
 * Owner or current member only (one 404 otherwise, like lobby-members).
 * 503 when Redis cannot say.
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

  const version = await readLobbyVersion(serverId);
  if (version === null) {
    return NextResponse.json({ error: 'Unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ version }, { headers: { 'Cache-Control': 'no-store' } });
}

export const GET = withApiSecurity(handleGet, {
  allowedMethods: ['GET'],
  rateLimit: { identifier: 'lobby-version', config: { windowMs: 60_000, maxRequests: 120 } },
});
