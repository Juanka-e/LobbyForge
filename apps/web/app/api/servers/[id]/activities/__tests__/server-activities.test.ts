import { beforeEach, describe, expect, it, vi } from 'vitest';

/** GET /api/servers/{id}/activities: which app runs in which room, as far as this viewer may see. */

const mocks = vi.hoisted(() => ({
  requireMaterializedSession: vi.fn(),
  getServerById: vi.fn(),
  isServerMember: vi.fn(),
  listOpenGameSessionsForServer: vi.fn(),
  resolveVisibleChannelIds: vi.fn(),
}));
vi.mock('@lobbyforge/db', () => ({
  getServerById: mocks.getServerById,
  isServerMember: mocks.isServerMember,
  listOpenGameSessionsForServer: mocks.listOpenGameSessionsForServer,
}));
vi.mock('@/lib/db', () => ({ getDb: () => ({ __db: true }) }));
vi.mock('@/lib/api-auth', () => ({ requireMaterializedSession: mocks.requireMaterializedSession }));
vi.mock('@/lib/presence-view', () => ({ resolveVisibleChannelIds: mocks.resolveVisibleChannelIds }));
vi.mock('@/lib/security-headers', () => ({ withApiSecurity: (handler: unknown) => handler }));

const SERVER = '10000000-0000-4000-8000-000000000001';
const VIEWER = '00000000-0000-4000-8000-000000000001';
const OPEN = { id: 's1', channelId: 'public', pluginId: 'quiz', status: 'running' };
const HIDDEN = { id: 's2', channelId: 'staff', pluginId: 'hushle', status: 'lobby' };

async function get(serverId = SERVER) {
  const { GET } = await import('../route.js');
  return GET(new Request(`https://example.test/api/servers/${serverId}/activities`), {
    params: Promise.resolve({ id: serverId }),
  });
}

beforeEach(() => {
  mocks.requireMaterializedSession.mockReset().mockReturnValue({ ok: true, session: { uid: VIEWER } });
  mocks.getServerById.mockReset().mockResolvedValue({ id: SERVER, ownerUserId: 'someone-else' });
  mocks.isServerMember.mockReset().mockResolvedValue(true);
  mocks.listOpenGameSessionsForServer.mockReset().mockResolvedValue([OPEN, HIDDEN]);
  mocks.resolveVisibleChannelIds.mockReset().mockResolvedValue(new Set(['public']));
});

describe('GET /api/servers/{id}/activities', () => {
  it('leaves out a game in a room the viewer cannot see', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ activities: [OPEN] });
  });

  it('someone who sees every channel gets every game', async () => {
    mocks.resolveVisibleChannelIds.mockResolvedValue(null);
    expect((await (await get()).json()).activities).toHaveLength(2);
  });

  it('a stranger, an unknown community and a made-up id get the same 404, and nothing is read', async () => {
    mocks.isServerMember.mockResolvedValue(false);
    expect((await get()).status).toBe(404);
    mocks.getServerById.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    expect((await get('nope')).status).toBe(404);
    expect(mocks.listOpenGameSessionsForServer).not.toHaveBeenCalled();
  });
});
