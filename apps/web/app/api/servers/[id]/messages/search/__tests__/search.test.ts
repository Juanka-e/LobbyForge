/** docs/MESSAGES.md "Search" and "Unread" — which channels count, and what a result says. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@lobbyforge/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, typeof value === 'function' ? vi.fn(async () => null) : value])),
    pgErrorCode: actual.pgErrorCode,
  };
});
vi.mock('@/lib/db', () => ({ getDb: () => ({}) }));
vi.mock('@/lib/security-headers', () => ({ withApiSecurity: (handler: unknown) => handler }));
vi.mock('@/lib/i18n/request-locale', () => ({ localeFromRequest: async () => 'tr' }));

import * as db from '@lobbyforge/db';
import { buildGuestSessionCookie } from '@/lib/guest-session';
import { GET as SEARCH } from '../route';
import { GET as UNREAD } from '../../../unread/route';

const SECRET = 's'.repeat(40);
const UID = '33333333-3333-4333-8333-333333333333';
const ADA = '33333333-3333-4333-8333-333333333334';
const SERVER = '44444444-4444-4444-8444-444444444444';
const GENERAL = '55555555-5555-4555-8555-555555555551';
const NEWS = '55555555-5555-4555-8555-555555555552';
const VOICE = '55555555-5555-4555-8555-555555555553';
const SECRET_CHANNEL = '55555555-5555-4555-8555-555555555554';

const channel = (id: string, name: string, type = 'text') => ({ id, name, type, serverId: SERVER });
const visible = [channel(GENERAL, 'genel'), channel(NEWS, 'duyuru', 'announcement'), channel(VOICE, 'ses', 'voice')];
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, channelId: GENERAL, userId: ADA, botId: null, content: 'merhaba', metadata: {}, replyToId: null,
  createdAt: new Date('2027-01-01T10:00:00Z'), editedAt: null, deletedAt: null, ...over,
});

async function get(handler: unknown, query = '') {
  const cookie = `lf_guest=${buildGuestSessionCookie({ gid: 'g_'.padEnd(34, 'b'), uid: UID, name: 'M' }, SECRET).raw}`;
  const res = await (handler as (req: Request, ctx: unknown) => Promise<Response>)(
    new Request(`https://c.example/x?${query}`, { headers: { cookie } }),
    { params: Promise.resolve({ id: SERVER }) }
  );
  return { status: res.status, body: (await res.json()) as { code?: string; messages: Array<Record<string, unknown>>; hasMore: boolean; channels: unknown } };
}
const searchInput = () => vi.mocked(db.searchMessages).mock.calls.at(-1)![1];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('LOBBYFORGE_SESSION_SECRET', SECRET);
  vi.mocked(db.getServerById).mockResolvedValue({ id: SERVER, ownerUserId: ADA } as never);
  vi.mocked(db.isServerMember).mockResolvedValue(true);
  vi.mocked(db.getUserPermissions).mockResolvedValue(['read_message_history'] as never);
  vi.mocked(db.listVisibleChannelsForMember).mockResolvedValue(visible as never);
  vi.mocked(db.listChannelsForServer).mockResolvedValue([...visible, channel(SECRET_CHANNEL, 'gizli')] as never);
  vi.mocked(db.getBlockedUserIds).mockResolvedValue(new Set());
  vi.mocked(db.searchMessages).mockResolvedValue({ messages: [], hasMore: false });
  vi.mocked(db.listReactionsForMessages).mockResolvedValue(new Map());
  vi.mocked(db.listAttachmentsForMessages).mockResolvedValue(new Map());
  vi.mocked(db.listReplyPreviews).mockResolvedValue(new Map());
  vi.mocked(db.listNamesInServer).mockResolvedValue(new Map([[ADA, 'Ada K.']]));
  vi.mocked(db.listChannelUnread).mockResolvedValue([{ channelId: GENERAL, unread: 2, mentions: 1 }]);
});

describe('GET …/messages/search', () => {
  it('looks through the text channels the member sees, and hands over who they blocked', async () => {
    const blocked = new Set(['x']);
    vi.mocked(db.getBlockedUserIds).mockResolvedValue(blocked);
    await get(SEARCH, `q=${encodeURIComponent('  iyi  akşamlar iyi ')}&before=2027-01-01T00:00:00.000Z&limit=10`);
    expect(searchInput()).toEqual({
      channelIds: [GENERAL, NEWS],
      terms: ['iyi', 'akşamlar'],
      pinned: false,
      excludeUserIds: blocked,
      before: new Date('2027-01-01T00:00:00Z'),
      limit: 10,
    });
  });

  it('each result is a listed message plus where it is and who wrote it', async () => {
    vi.mocked(db.searchMessages).mockResolvedValue({
      messages: [
        row('a'),
        row('b', { channelId: NEWS, userId: null, metadata: { webhook: { id: 'w', name: 'CI' } } }),
        row('c', { userId: null, botId: 'bot-1', metadata: { bot: { id: 'bot-1', name: 'Yardımcı', type: 'custom' } } }),
      ] as never,
      hasMore: true,
    });
    const { body } = await get(SEARCH, 'q=merhaba');
    expect(body.hasMore).toBe(true);
    expect(body.messages[0]).toMatchObject({
      id: 'a', channelId: GENERAL, channelName: 'genel', authorName: 'Ada K.', userId: ADA, content: 'merhaba',
      blocked: false, replyTo: null, reactions: [], attachments: [],
    });
    expect(body.messages.slice(1).map((m) => [m.channelName, m.authorName])).toEqual([['duyuru', 'CI'], ['genel', 'Yardımcı']]);
    // One lookup per feature for the whole page.
    for (const query of [db.listReactionsForMessages, db.listAttachmentsForMessages, db.listNamesInServer]) {
      expect(query).toHaveBeenCalledTimes(1);
    }
  });

  it('pinned=1 needs no words; with words it takes both', async () => {
    expect((await get(SEARCH, `pinned=1&channelId=${GENERAL}`)).status).toBe(200);
    expect(searchInput()).toMatchObject({ channelIds: [GENERAL], terms: [], pinned: true, limit: 25 });
    await get(SEARCH, 'pinned=1&q=kural');
    expect(searchInput()).toMatchObject({ terms: ['kural'], pinned: true });
  });

  it.each([
    ['', 'invalid_query'], ['q=a', 'invalid_query'], ['q=%20%20a%20', 'invalid_query'], ['pinned=1&q=a', 'invalid_query'],
    ['pinned=true', 'invalid_query'], [`q=${'x'.repeat(101)}`, 'invalid_query'],
    ['q=ab&before=yesterday', 'invalid_cursor'], ['q=ab&limit=0', 'invalid_limit'], ['q=ab&limit=x', 'invalid_limit'],
  ])('400 for ?%s (%s)', async (query, code) => {
    expect(await get(SEARCH, query)).toMatchObject({ status: 400, body: { code } });
    expect(db.searchMessages).not.toHaveBeenCalled();
  });

  it('a hidden, a voice and an unknown channel answer alike', async () => {
    for (const id of [SECRET_CHANNEL, VOICE, UID, 'nope']) {
      expect(await get(SEARCH, `q=ab&channelId=${id}`)).toMatchObject({ status: 404, body: { code: 'channel_not_found' } });
    }
    expect(db.searchMessages).not.toHaveBeenCalled();
    vi.mocked(db.getUserPermissions).mockResolvedValue(['read_message_history', 'manage_channels'] as never);
    expect((await get(SEARCH, `q=ab&channelId=${SECRET_CHANNEL}`)).status).toBe(200);
  });

  it('refuses a non-member and a role without history; a slow search is a 503', async () => {
    vi.mocked(db.getUserPermissions).mockResolvedValueOnce(['send_messages'] as never);
    expect(await get(SEARCH, 'q=ab')).toMatchObject({ status: 403, body: { code: 'read_history_forbidden' } });
    vi.mocked(db.isServerMember).mockResolvedValueOnce(false);
    expect(await get(SEARCH, 'q=ab')).toMatchObject({ status: 403, body: { code: 'not_a_member' } });
    expect(db.searchMessages).not.toHaveBeenCalled();
    vi.mocked(db.searchMessages).mockRejectedValueOnce(Object.assign(new Error('wrapped'), { cause: { code: '57014' } }));
    expect(await get(SEARCH, 'q=ab')).toMatchObject({ status: 503, body: { code: 'search_timeout' } });
  });
});

describe('GET …/unread', () => {
  it('counts the same channels', async () => {
    expect(await get(UNREAD)).toEqual({ status: 200, body: { channels: [{ channelId: GENERAL, unread: 2, mentions: 1 }] } });
    expect(db.listChannelUnread).toHaveBeenCalledWith({}, { serverId: SERVER, userId: UID, channelIds: [GENERAL, NEWS] });
  });

  it('a role without history has nothing unread; a non-member is refused', async () => {
    vi.mocked(db.getUserPermissions).mockResolvedValueOnce([] as never);
    vi.mocked(db.listChannelUnread).mockResolvedValueOnce([]);
    expect(await get(UNREAD)).toEqual({ status: 200, body: { channels: [] } });
    expect(vi.mocked(db.listChannelUnread).mock.calls[0]![1].channelIds).toEqual([]);
    vi.mocked(db.isServerMember).mockResolvedValueOnce(false);
    expect((await get(UNREAD)).status).toBe(403);
  });
});
