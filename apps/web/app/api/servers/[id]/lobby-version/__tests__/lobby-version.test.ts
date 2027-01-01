import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

/**
 * docs/REALTIME.md "Lobby structure": GET /api/servers/{id}/lobby-version
 * answers the community's structure counter — to its owner and members
 * only, a count and nothing else.
 */

const mocks = vi.hoisted(() => ({
  requireMaterializedSession: vi.fn(),
  getServerById: vi.fn(),
  isServerMember: vi.fn(),
  readLobbyVersion: vi.fn(),
}));
vi.mock('@lobbyforge/db', () => ({ getServerById: mocks.getServerById, isServerMember: mocks.isServerMember }));
vi.mock('@/lib/db', () => ({ getDb: () => ({ __db: true }) }));
vi.mock('@/lib/api-auth', () => ({ requireMaterializedSession: mocks.requireMaterializedSession }));
vi.mock('@/lib/member-bus', () => ({ readLobbyVersion: mocks.readLobbyVersion }));
vi.mock('@/lib/security-headers', () => ({ withApiSecurity: (handler: unknown) => handler }));

const SERVER = '10000000-0000-4000-8000-000000000001';
const VIEWER = '00000000-0000-4000-8000-000000000001';

async function get(serverId = SERVER) {
  const { GET } = await import('../route.js');
  return GET(new Request(`https://example.test/api/servers/${serverId}/lobby-version`), {
    params: Promise.resolve({ id: serverId }),
  });
}

beforeEach(() => {
  mocks.requireMaterializedSession.mockReset().mockReturnValue({ ok: true, session: { uid: VIEWER } });
  mocks.getServerById.mockReset().mockResolvedValue({ id: SERVER, ownerUserId: 'someone-else' });
  mocks.isServerMember.mockReset().mockResolvedValue(true);
  mocks.readLobbyVersion.mockReset().mockResolvedValue(4);
});

describe('GET /api/servers/{id}/lobby-version', () => {
  it('a member gets the count, never cached', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ version: 4 });
    expect(mocks.readLobbyVersion).toHaveBeenCalledWith(SERVER);
  });

  it('the owner needs no membership row', async () => {
    mocks.getServerById.mockResolvedValue({ id: SERVER, ownerUserId: VIEWER });
    mocks.isServerMember.mockResolvedValue(false);
    expect((await get()).status).toBe(200);
  });

  it('anyone else, an unknown community and a made-up id get the same 404, and nothing is read', async () => {
    mocks.isServerMember.mockResolvedValue(false);
    expect((await get()).status).toBe(404);
    mocks.getServerById.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    expect((await get('not-a-uuid')).status).toBe(404);
    expect(mocks.readLobbyVersion).not.toHaveBeenCalled();
  });

  it('no session: the session helper’s answer', async () => {
    mocks.requireMaterializedSession.mockReturnValue({ ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) });
    expect((await get()).status).toBe(401);
    expect(mocks.getServerById).not.toHaveBeenCalled();
  });

  it('503 when Redis cannot say', async () => {
    mocks.readLobbyVersion.mockResolvedValue(null);
    expect((await get()).status).toBe(503);
  });
});
