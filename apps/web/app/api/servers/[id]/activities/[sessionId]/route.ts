import { NextResponse } from 'next/server';
import {
  getGameSessionById,
  getServerById,
  isServerMember,
  listPlayersForSession,
  users,
} from '@lobbyforge/db';
import { asc, inArray } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { readGuestSession } from '@/lib/guest-session';
import { withApiSecurity } from '@/lib/security-headers';
import { authorizeSessionChannelVisibility } from '@/lib/permissions';
import { getPluginServer } from '@/lib/plugin-server-registry';
import { projectStateForViewer, sandboxLocaleFor } from '@/lib/plugin-projection';
import { getVoiceRoomSnapshot, pluginRequiresVoice } from '@/lib/activity-voice';
import { hostViewJson, resolveActivityHost } from '@/lib/activity-host';
import { fireDueSessionTimers, readStoredTimers, timersDueAtJson } from '@/lib/activity-timers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function getSessionSecret(): string {
  const secret = process.env.LOBBYFORGE_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('LOBBYFORGE_SESSION_SECRET must be set to at least 32 characters');
  }
  return secret;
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

async function handleGet(
  _req: Request,
  ctx: { params: Promise<{ id: string; sessionId: string }> }
): Promise<NextResponse> {
  const { id: serverId, sessionId } = await ctx.params;
  const session = await resolveSession(_req);
  if (!session.ok) return session.response;

  try {
    const server = await getServerById(getDb(), serverId);
    if (!server) {
      return NextResponse.json({ error: 'Server not found' }, { status: 404 });
    }
    if (server.ownerUserId !== session.uid) {
      if (!(await isServerMember(getDb(), session.uid, serverId))) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    }
    const row = await getGameSessionById(getDb(), sessionId);
    if (!row) {
      return NextResponse.json({ error: 'Activity not found' }, { status: 404 });
    }
    if (row.serverId !== serverId) {
      // Defence-in-depth — the path encodes the server, but a
      // caller shouldn't be able to read another server's session
      // by guessing the sessionId.
      return NextResponse.json({ error: 'Activity not found' }, { status: 404 });
    }

    // SEC-002: private-channel rules — membership alone is not enough;
    // the session's channel may be role-gated. Owner/manage_channels
    // bypass (same policy as action/end).
    const visibility = await authorizeSessionChannelVisibility(
      session.uid,
      serverId,
      row,
      server.ownerUserId
    );
    if (!visibility.ok) return visibility.response;

    // A game played over voice whose host left the voice room hands
    // hosting over lazily — a state read is one of the moments it happens
    // (lib/activity-host.ts). `host` tells the panel where that stands.
    const plugin = getPluginServer(row.pluginId);
    let hostUserId: string | null = row.createdBy ?? null;
    let host: Record<string, unknown> | undefined;
    if (pluginRequiresVoice(plugin) && plugin) {
      const voice = await getVoiceRoomSnapshot(serverId, row.channelId);
      const resolved = await resolveActivityHost({
        db: getDb(),
        row,
        plugin,
        voice,
        ownerUserId: server.ownerUserId ?? null,
      });
      if (resolved) {
        hostUserId = resolved.view.hostUserId;
        host = hostViewJson(resolved.view);
      }
    }

    const players = await listPlayersForSession(getDb(), sessionId);
    // Join with users to include the display name in the player list so
    // the plugin's renderClient can show "Explainer: Alice" instead of
    // "Explainer: u-abcdef". One round-trip with a single IN.
    const playerUserIds = players.map((p) => p.userId);
    const userRows =
      playerUserIds.length === 0
        ? []
        : await getDb()
            .select({ id: users.id, displayName: users.displayName })
            .from(users)
            .where(inArray(users.id, playerUserIds))
            .orderBy(asc(users.displayName));
    const userById = new Map(userRows.map((u) => [u.id, u.displayName]));

    // State versioning: if the registered plugin exposes a
    // `migrateState(raw)`, run it on the persisted JSONB so the
    // panel + reducer see the current shape even when the row was
    // written by an older build. The migrator is idempotent; it's
    // safe to run on every read. Awaited: a marketplace plugin migrates
    // in the plugin-worker and returns a Promise (unawaited it reached the
    // client as `{}`).
    // After a host change the plugin's own state may have moved too
    // (`onHostChange`): read it again rather than serve the stale row.
    let stateRow =
      hostUserId !== (row.createdBy ?? null) ? ((await getGameSessionById(getDb(), sessionId)) ?? row) : row;
    // A read is one of the moments the plugin's due timers fire (lazily,
    // under the session lock — lib/activity-timers.ts). What fired is the
    // state this viewer gets.
    const now = Date.now();
    const fired = await fireDueSessionTimers({
      db: getDb(),
      row: stateRow,
      plugin,
      hostUserId,
      locale: sandboxLocaleFor(_req),
      now,
    });
    if (fired) stateRow = fired.row;
    const state = fired
      ? fired.state
      : plugin?.migrateState
        ? await plugin.migrateState(stateRow.state)
        : stateRow.state;

    // LF-001: EVERYONE gets the projection — including the host. The
    // canonical projector (lib/activity-projection.ts, shared across all
    // routes) strips secret fields (Hushle's deck/currentCard rules,
    // Quiz's correctIndex) so a player inspecting the Network tab
    // cannot cheat. ADR-007: a marketplace plugin projects with its own
    // projectState in the plugin worker; a failure is a 500, never the
    // unprojected state.
    const projectedState = await projectStateForViewer({
      plugin,
      pluginId: row.pluginId,
      state,
      viewerUserId: session.uid,
      ctx: {
        sessionId: row.id,
        serverId: row.serverId,
        hostUserId,
      },
    });

    return NextResponse.json(
      {
        activity: {
          id: row.id,
          serverId: row.serverId,
          channelId: row.channelId,
          pluginId: row.pluginId,
          status: stateRow.status,
          state: projectedState,
          // Orders this answer among the live events (app/room/useActivitySession.ts).
          revision: (stateRow as { revision?: number }).revision,
          publicSummary: row.publicSummary,
          // The host (the session's creator until hosting moves).
          createdBy: hostUserId,
          ...(host ? { host } : {}),
          // When the plugin's pending timers fall due — never what they do.
          // With the server's clock, so the panel re-reads at the right
          // moment whatever its own clock says (lib/activity-next-check.ts).
          timersDueAt: timersDueAtJson(readStoredTimers(stateRow.timers)),
          now: new Date(now).toISOString(),
          createdAt: row.createdAt.toISOString(),
          startedAt: row.startedAt ? row.startedAt.toISOString() : null,
          players: players.map((p) => ({
            userId: p.userId,
            name: userById.get(p.userId) ?? null,
            status: p.status,
            score: p.score,
          })),
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to load activity' },
      { status: 500 }
    );
  }
}

export const GET = withApiSecurity(handleGet, {
  allowedMethods: ['GET'],
  rateLimit: { identifier: 'activity-get', config: { windowMs: 60_000, maxRequests: 60 } },
});
