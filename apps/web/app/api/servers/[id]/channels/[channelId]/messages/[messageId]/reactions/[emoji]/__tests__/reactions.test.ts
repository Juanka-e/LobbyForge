/** docs/MESSAGES.md "Reactions" — who may react, what comes back, what is broadcast. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@lobbyforge/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, typeof value === 'function' ? vi.fn(async () => null) : value]));
});
const h = vi.hoisted(() => ({
  access: vi.fn(),
  permission: vi.fn(),
  publish: vi.fn(),
  verified: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ getDb: () => ({}) }));
vi.mock('@/lib/security-headers', () => ({ withApiSecurity: (handler: unknown) => handler }));
vi.mock('@/lib/message-authorization', () => ({ authorizeChannelMessageAccess: h.access }));
vi.mock('@/lib/permissions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/permissions')>()),
  authorizeServerPermission: h.permission,
}));
vi.mock('@/lib/chat-bus', () => ({ publishChatReactionUpdate: h.publish }));
vi.mock('@/lib/mail/verification', () => ({ requireVerifiedEmail: h.verified }));

import * as db from '@lobbyforge/db';
import { buildGuestSessionCookie } from '@/lib/guest-session';
import { DELETE, GET, PUT } from '../route';

const SECRET = 's'.repeat(40);
const UID = '33333333-3333-4333-8333-333333333333';
const AUTHOR = '33333333-3333-4333-8333-333333333334';
const SERVER = '44444444-4444-4444-8444-444444444444';
const CHANNEL = '55555555-5555-4555-8555-555555555555';
const MESSAGE = '66666666-6666-4666-8666-666666666666';
const AT = new Date('2027-01-01T10:00:00Z');

type Handler = (req: Request, ctx: { params: Promise<{ id: string; channelId: string; messageId: string; emoji: string }> }) => Promise<Response>;

async function call(handler: unknown, emoji = '👍', options: { cookie?: string; messageId?: string } = {}) {
  const messageId = options.messageId ?? MESSAGE;
  const cookie =
    options.cookie ?? `lf_guest=${buildGuestSessionCookie({ gid: 'g_'.padEnd(34, 'b'), uid: UID, name: 'M' }, SECRET).raw}`;
  const res = await (handler as Handler)(new Request('https://c.example/x', { headers: { cookie } }), {
    params: Promise.resolve({ id: SERVER, channelId: CHANNEL, messageId, emoji }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('LOBBYFORGE_SESSION_SECRET', SECRET);
  h.access.mockResolvedValue({ ok: true, context: {} });
  h.permission.mockResolvedValue({ ok: true });
  h.verified.mockResolvedValue(null);
  vi.mocked(db.getMessageById).mockResolvedValue({ id: MESSAGE, channelId: CHANNEL, userId: AUTHOR } as never);
  vi.mocked(db.getBlockedUserIds).mockResolvedValue(new Set());
  vi.mocked(db.getActiveMemberTimeout).mockResolvedValue(null);
  vi.mocked(db.addReaction).mockResolvedValue({ ok: true, changed: true, reactions: [{ emoji: '👍', count: 2, me: true }], at: AT });
  vi.mocked(db.removeReaction).mockResolvedValue({ ok: true, changed: true, reactions: [], at: AT });
  vi.mocked(db.listReactionUsers).mockResolvedValue([{ id: AUTHOR, displayName: 'Ada' }]);
});

describe('PUT', () => {
  it('adds it, answers with the caller’s view and broadcasts once', async () => {
    expect(await call(PUT)).toEqual({ status: 200, body: { reactions: [{ emoji: '👍', count: 2, me: true }] } });
    expect(db.addReaction).toHaveBeenCalledWith({}, { messageId: MESSAGE, userId: UID, emoji: '👍' });
    expect(h.access).toHaveBeenCalledWith({ userId: UID, serverId: SERVER, channelId: CHANNEL, operation: 'read' });
    expect(h.permission).toHaveBeenCalledWith(UID, SERVER, 'add_reactions');
    expect(h.publish).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ serverId: SERVER, channelId: CHANNEL, messageId: MESSAGE, actorId: UID, at: AT })
    );
  });

  it('broadcasts nothing when nothing changed', async () => {
    vi.mocked(db.addReaction).mockResolvedValue({ ok: true, changed: false, reactions: [], at: AT });
    expect((await call(PUT)).status).toBe(200);
    expect(h.publish).not.toHaveBeenCalled();
  });

  it('decodes an encoded segment and stores one form of an emoji', async () => {
    await call(PUT, encodeURIComponent('❤️'));
    await call(PUT, '❤');
    expect(vi.mocked(db.addReaction).mock.calls.map(([, input]) => input.emoji)).toEqual(['❤️', '❤️']);
  });

  it.each(['a', '1', 'ok', '👍👍', '<b>', '%', ':smile:', ' '])('refuses %j', async (emoji) => {
    expect(await call(PUT, emoji)).toMatchObject({ status: 400, body: { code: 'invalid_emoji' } });
    expect(db.addReaction).not.toHaveBeenCalled();
  });

  it.each([
    ['add_reactions_forbidden', () => h.permission.mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 403 }) })],
    ['timed_out', () => vi.mocked(db.getActiveMemberTimeout).mockResolvedValue(new Date())],
    ['author_blocked', () => vi.mocked(db.getBlockedUserIds).mockResolvedValue(new Set([AUTHOR]))],
  ])('403 %s — but taking one’s own back stays possible', async (code, arrange) => {
    arrange();
    expect(await call(PUT)).toMatchObject({ status: 403, body: { code } });
    expect(db.addReaction).not.toHaveBeenCalled();
    expect((await call(DELETE)).status).toBe(200);
  });

  it('409 for a 21st emoji, 404 for a message that is gone, elsewhere or malformed', async () => {
    vi.mocked(db.addReaction).mockResolvedValueOnce({ ok: false, reason: 'too_many' });
    expect(await call(PUT)).toMatchObject({ status: 409, body: { code: 'too_many_reactions' } });
    vi.mocked(db.addReaction).mockResolvedValueOnce({ ok: false, reason: 'not_found' });
    expect(await call(PUT)).toMatchObject({ status: 404, body: { code: 'message_not_found' } });
    vi.mocked(db.getMessageById).mockResolvedValueOnce({ id: MESSAGE, channelId: SERVER, userId: AUTHOR } as never);
    expect(await call(PUT)).toMatchObject({ status: 404, body: { code: 'message_not_found' } });
    expect(await call(PUT, '👍', { messageId: 'nope' })).toMatchObject({ status: 404 });
    expect(h.publish).not.toHaveBeenCalled();
  });

  it('needs a session and read access to the channel', async () => {
    expect((await call(PUT, '👍', { cookie: '' })).status).toBe(401);
    h.access.mockImplementation(async () => ({ ok: false, response: NextResponse.json({ error: 'Channel not found' }, { status: 404 }) }));
    for (const handler of [PUT, DELETE, GET]) expect((await call(handler)).status).toBe(404);
    expect(db.getMessageById).not.toHaveBeenCalled();
  });
});

describe('GET', () => {
  it('lists who reacted, without the people the viewer blocked', async () => {
    const blocked = new Set(['someone']);
    vi.mocked(db.getBlockedUserIds).mockResolvedValue(blocked);
    expect(await call(GET)).toEqual({ status: 200, body: { users: [{ id: AUTHOR, displayName: 'Ada' }] } });
    expect(db.listReactionUsers).toHaveBeenCalledWith({}, { messageId: MESSAGE, emoji: '👍', serverId: SERVER, excludeUserIds: blocked });
  });

  it('says nothing about a blocked author’s message', async () => {
    vi.mocked(db.getBlockedUserIds).mockResolvedValue(new Set([AUTHOR]));
    expect((await call(GET)).body).toEqual({ users: [] });
    expect((await call(DELETE)).body).toEqual({ reactions: [] });
  });
});
