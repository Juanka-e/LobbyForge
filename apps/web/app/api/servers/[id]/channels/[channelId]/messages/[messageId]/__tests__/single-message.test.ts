import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGuestSessionCookie, type GuestIdentity } from '@/lib/guest-session';

/**
 * LF-SEC-002 regression: the single-message route must enforce the SAME
 * canonical policy as the message list — membership + role-gated channel
 * visibility + READ_MESSAGE_HISTORY. The old local check verified only
 * membership and row relationships, so a user whose private-channel role
 * or history permission was removed could still fetch any message by
 * known ID. Mutations additionally require author-or-MANAGE_MESSAGES and
 * NEVER bypass channel visibility just because the caller authored the
 * old message.
 */

const getServerById = vi.fn();
const isServerMember = vi.fn();
const getChannelById = vi.fn();
const getMessageById = vi.fn();
const updateMessage = vi.fn();
const softDeleteMessage = vi.fn();
const getUserPermissions = vi.fn();
const getActiveMemberTimeout = vi.fn();
const logAction = vi.fn().mockResolvedValue(undefined);

vi.mock('@lobbyforge/db', async () => ({
  ...(await import('@/lib/__tests__/chat-db-mock')).chatDbMock,
  getActiveMemberTimeout,
  getServerById,
  isServerMember,
  getChannelById,
  getMessageById,
  updateMessage,
  softDeleteMessage,
  getUserPermissions,
  logAction,
}));

vi.mock('@/lib/security-headers', () => ({
  withApiSecurity: (handler: unknown) => handler,
  applySecurityHeaders: (r: unknown) => r,
}));

const authorizeChannelVisibility = vi.fn().mockResolvedValue({ ok: true });
vi.mock('@/lib/permissions', () => ({
  CorePermission: new Proxy({}, { get: (_t, key: string) => key.toLowerCase() }),
  authorizeServerPermission: async (_uid: string, _sid: string, required: string) => {
    const perms = await getUserPermissions();
    if (perms.includes('administrator') || perms.includes(required)) return { ok: true };
    return { ok: false, response: Response.json({ error: 'Forbidden' }, { status: 403 }) };
  },
  hasPermission: (perms: string[], required: string) =>
    perms.includes('administrator') || perms.includes(required),
  authorizeChannelVisibility: (...args: unknown[]) => authorizeChannelVisibility(...args),
}));

vi.mock('@/lib/db', () => ({ getDb: () => ({ __mockDbClient: true }) }));

// Bot API v2: edits and deletes are published for bots (chat topic for the
// event stream, the cached fan-out for outgoing endpoints).
const publishChatMessageUpdate = vi.fn();
const publishChatMessageDelete = vi.fn();
vi.mock('@/lib/chat-bus', () => ({ publishChatMessageUpdate, publishChatMessageDelete }));
const emitMessageEvent = vi.fn();
vi.mock('@/lib/bots/events', () => ({ emitMessageEvent }));

const SECRET = 'x'.repeat(32);
const SERVER_ID = 'srv-1';
const CHANNEL_ID = 'ch-1';
const MESSAGE_ID = 'msg-1';
const USER_ID = 'user-1';
const AUTHOR_ID = 'user-2';
const OWNER_ID = 'owner-1';

function messageRow(userId: string = AUTHOR_ID) {
  return {
    id: MESSAGE_ID,
    channelId: CHANNEL_ID,
    userId,
    content: 'hello world',
    metadata: {},
    replyToId: null,
    createdAt: new Date('2026-06-01T00:00:00Z'),
    editedAt: null,
    deletedAt: null,
  };
}

beforeEach(() => {
  process.env.LOBBYFORGE_SESSION_SECRET = SECRET;
  for (const fn of [
    getServerById,
    isServerMember,
    getChannelById,
    getMessageById,
    updateMessage,
    softDeleteMessage,
    getUserPermissions,
    getActiveMemberTimeout,
    authorizeChannelVisibility,
    publishChatMessageUpdate,
    publishChatMessageDelete,
    emitMessageEvent,
  ]) {
    fn.mockReset();
  }
  getActiveMemberTimeout.mockResolvedValue(null);
  logAction.mockReset().mockResolvedValue(undefined);
  getServerById.mockResolvedValue({ id: SERVER_ID, ownerUserId: OWNER_ID });
  isServerMember.mockResolvedValue(true);
  getChannelById.mockResolvedValue({ id: CHANNEL_ID, serverId: SERVER_ID });
  getMessageById.mockResolvedValue(messageRow());
  getUserPermissions.mockResolvedValue(['read_message_history', 'send_messages']);
  authorizeChannelVisibility.mockResolvedValue({ ok: true });
  updateMessage.mockImplementation(async (_db: unknown, _id: string, patch: object) => ({
    ...messageRow(),
    ...patch,
  }));
  softDeleteMessage.mockResolvedValue(undefined);
});

function makeCookie(uid: string = USER_ID): string {
  const identity: GuestIdentity = { gid: 'g_'.padEnd(34, 'a'), uid, name: 'T' };
  return `lf_guest=${buildGuestSessionCookie(identity, SECRET).raw}`;
}

async function call(
  method: 'GET' | 'PATCH' | 'DELETE',
  uid: string = USER_ID,
  body?: object
): Promise<Response> {
  const mod = await import('../route.js');
  const handler = mod[method] as unknown as (req: Request, ctx: unknown) => Promise<Response>;
  return handler(
    new Request(
      `https://example.test/api/servers/${SERVER_ID}/channels/${CHANNEL_ID}/messages/${MESSAGE_ID}`,
      {
        method,
        headers: { cookie: makeCookie(uid), 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }
    ),
    { params: Promise.resolve({ id: SERVER_ID, channelId: CHANNEL_ID, messageId: MESSAGE_ID }) }
  );
}

describe('GET single message — LF-SEC-002 canonical policy', () => {
  it('returns the message to a member with visibility + history', async () => {
    const res = await call('GET');
    expect(res.status).toBe(200);
    const json = (await res.json()) as { message: { id: string } };
    expect(json.message.id).toBe(MESSAGE_ID);
  });

  it('403 when the channel visibility check denies (private channel, role removed)', async () => {
    authorizeChannelVisibility.mockResolvedValue({
      ok: false,
      response: Response.json({ error: 'no access' }, { status: 403 }),
    });
    const res = await call('GET');
    expect(res.status).toBe(403);
    expect(getMessageById).not.toHaveBeenCalled();
  });

  it('403 when READ_MESSAGE_HISTORY is missing (write-only channel)', async () => {
    getUserPermissions.mockResolvedValue(['send_messages']);
    const res = await call('GET');
    expect(res.status).toBe(403);
    expect(getMessageById).not.toHaveBeenCalled();
  });

  it('404 when the message belongs to a different channel', async () => {
    getMessageById.mockResolvedValue({ ...messageRow(), channelId: 'other-channel' });
    const res = await call('GET');
    expect(res.status).toBe(404);
  });

  it('404 when the channel belongs to a different server', async () => {
    getChannelById.mockResolvedValue({ id: CHANNEL_ID, serverId: 'other-server' });
    const res = await call('GET');
    expect(res.status).toBe(404);
  });

  it('403 for a non-member', async () => {
    isServerMember.mockResolvedValue(false);
    const res = await call('GET');
    expect(res.status).toBe(403);
  });
});

describe('PATCH/DELETE single message — visibility never bypassed by authorship', () => {
  it('the author with channel access can edit their own message', async () => {
    const res = await call('PATCH', AUTHOR_ID, { content: 'edited' });
    expect(res.status).toBe(200);
    expect(updateMessage).toHaveBeenCalled();
  });

  it('LF-SEC-002: the author CANNOT edit after losing channel access', async () => {
    authorizeChannelVisibility.mockResolvedValue({
      ok: false,
      response: Response.json({ error: 'no access' }, { status: 403 }),
    });
    const res = await call('PATCH', AUTHOR_ID, { content: 'edited' });
    expect(res.status).toBe(403);
    expect(updateMessage).not.toHaveBeenCalled();
  });

  it('a non-author without MANAGE_MESSAGES cannot edit', async () => {
    const res = await call('PATCH', USER_ID, { content: 'nope' });
    expect(res.status).toBe(403);
    expect(updateMessage).not.toHaveBeenCalled();
  });

  it('a non-author without MANAGE_MESSAGES cannot delete', async () => {
    const res = await call('DELETE', USER_ID);
    expect(res.status).toBe(403);
    expect(softDeleteMessage).not.toHaveBeenCalled();
  });

  it('MANAGE_MESSAGES holders can moderate (with channel access)', async () => {
    getUserPermissions.mockResolvedValue(['read_message_history', 'manage_messages']);
    const res = await call('DELETE', USER_ID);
    expect(res.status).toBe(200);
    expect(softDeleteMessage).toHaveBeenCalled();
  });
});

describe('PATCH single message — beta-review: timeouts apply to edits', () => {
  it('a timed-out author cannot edit their own message (same gate as POST)', async () => {
    const until = new Date(Date.now() + 60_000);
    getActiveMemberTimeout.mockResolvedValue(until);
    const res = await call('PATCH', AUTHOR_ID, { content: 'still posting' });
    expect(res.status).toBe(403);
    const json = (await res.json()) as { error: string; until: string };
    expect(json.error).toMatch(/timed out/i);
    expect(json.until).toBe(until.toISOString());
    expect(getActiveMemberTimeout).toHaveBeenCalledWith(expect.anything(), SERVER_ID, AUTHOR_ID);
    expect(updateMessage).not.toHaveBeenCalled();
  });

  it('a timed-out moderator cannot pin either', async () => {
    getUserPermissions.mockResolvedValue(['read_message_history', 'manage_messages']);
    getActiveMemberTimeout.mockResolvedValue(new Date(Date.now() + 60_000));
    const res = await call('PATCH', USER_ID, { pinned: true });
    expect(res.status).toBe(403);
    expect(updateMessage).not.toHaveBeenCalled();
  });

  it('an expired / cleared timeout does not block the edit', async () => {
    getActiveMemberTimeout.mockResolvedValue(null);
    const res = await call('PATCH', AUTHOR_ID, { content: 'edited' });
    expect(res.status).toBe(200);
    expect(updateMessage).toHaveBeenCalled();
  });
});

// Security review 2026-10 (A1): deleting someone else's message is
// moderation, and a timed-out moderator kept doing it.
describe('DELETE single message — a timed-out member moderates nothing', () => {
  it("403 actor_timed_out: a timed-out moderator cannot delete another member's message", async () => {
    const until = new Date(Date.now() + 60_000);
    getUserPermissions.mockResolvedValue(['read_message_history', 'manage_messages']);
    getActiveMemberTimeout.mockResolvedValue(until);
    const res = await call('DELETE', USER_ID);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'actor_timed_out', until: until.toISOString() });
    expect(getActiveMemberTimeout).toHaveBeenCalledWith(expect.anything(), SERVER_ID, USER_ID);
    expect(softDeleteMessage).not.toHaveBeenCalled();
    expect(publishChatMessageDelete).not.toHaveBeenCalled();
    expect(logAction).not.toHaveBeenCalled();
  });

  it('a timed-out author may still take back their own message', async () => {
    getActiveMemberTimeout.mockResolvedValue(new Date(Date.now() + 60_000));
    const res = await call('DELETE', AUTHOR_ID);
    expect(res.status).toBe(200);
    expect(softDeleteMessage).toHaveBeenCalled();
    expect(getActiveMemberTimeout).not.toHaveBeenCalled();
  });

  it('the owner is never asked about a timeout', async () => {
    getUserPermissions.mockResolvedValue(['administrator']);
    getActiveMemberTimeout.mockResolvedValue(new Date(Date.now() + 60_000));
    const res = await call('DELETE', OWNER_ID);
    expect(res.status).toBe(200);
    expect(getActiveMemberTimeout).not.toHaveBeenCalled();
  });
});

describe('PATCH/DELETE single message — Bot API v2 events', () => {
  it('an edit is published on the chat topic and to the endpoint fan-out', async () => {
    const res = await call('PATCH', AUTHOR_ID, { content: 'edited' });
    expect(res.status).toBe(200);
    expect(publishChatMessageUpdate).toHaveBeenCalledWith({
      serverId: SERVER_ID,
      channelId: CHANNEL_ID,
      messageId: MESSAGE_ID,
      botId: undefined,
    });
    expect(emitMessageEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        serverId: SERVER_ID,
        channel: { id: CHANNEL_ID },
        event: 'message_update',
        message: expect.objectContaining({ id: MESSAGE_ID, content: 'edited', userId: AUTHOR_ID }),
      })
    );
  });

  it('a pin is not an edit: nothing is published', async () => {
    getUserPermissions.mockResolvedValue(['read_message_history', 'manage_messages']);
    const res = await call('PATCH', USER_ID, { pinned: true });
    expect(res.status).toBe(200);
    expect(publishChatMessageUpdate).not.toHaveBeenCalled();
    expect(emitMessageEvent).not.toHaveBeenCalled();
  });

  it('a delete is published with the author bot, so that bot never hears its own', async () => {
    getMessageById.mockResolvedValue({ ...messageRow(AUTHOR_ID), botId: null });
    const res = await call('DELETE', AUTHOR_ID);
    expect(res.status).toBe(200);
    expect(publishChatMessageDelete).toHaveBeenCalledWith({
      serverId: SERVER_ID,
      channelId: CHANNEL_ID,
      messageId: MESSAGE_ID,
      botId: null,
    });
    expect(emitMessageEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'message_delete', message: { id: MESSAGE_ID } })
    );
  });

  it('a moderator deleting a bot message names that bot', async () => {
    getUserPermissions.mockResolvedValue(['read_message_history', 'manage_messages']);
    getMessageById.mockResolvedValue({ ...messageRow(AUTHOR_ID), userId: null, botId: 'bot-9' });
    const res = await call('DELETE', USER_ID);
    expect(res.status).toBe(200);
    expect(publishChatMessageDelete).toHaveBeenCalledWith(expect.objectContaining({ botId: 'bot-9' }));
    expect(emitMessageEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'message_delete', message: { id: MESSAGE_ID, bot: { id: 'bot-9', name: '' } } })
    );
  });

  it('a refused edit or delete publishes nothing', async () => {
    expect((await call('PATCH', USER_ID, { content: 'not mine' })).status).toBe(403);
    expect((await call('DELETE', USER_ID)).status).toBe(403);
    expect(publishChatMessageUpdate).not.toHaveBeenCalled();
    expect(publishChatMessageDelete).not.toHaveBeenCalled();
    expect(emitMessageEvent).not.toHaveBeenCalled();
  });
});
