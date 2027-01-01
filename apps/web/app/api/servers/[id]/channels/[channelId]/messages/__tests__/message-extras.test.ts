/** docs/MESSAGES.md — replies, reactions and images on the list, one message, and the answer to a post. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@lobbyforge/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, typeof value === 'function' ? vi.fn(async () => null) : value]));
});
const h = vi.hoisted(() => ({ publish: vi.fn(), moderate: vi.fn(), access: vi.fn() }));
vi.mock('@/lib/db', () => ({ getDb: () => ({}) }));
vi.mock('@/lib/security-headers', () => ({ withApiSecurity: (handler: unknown) => handler }));
vi.mock('@/lib/message-authorization', () => ({ authorizeChannelMessageAccess: h.access }));
vi.mock('@/lib/mail/verification', () => ({ requireVerifiedEmail: async () => null }));
vi.mock('@/lib/chat-bus', () => ({ publishChatMessage: h.publish }));
vi.mock('@/lib/bots/moderation', () => ({ moderateMessage: h.moderate }));
vi.mock('@/lib/bots/events', () => ({ emitMessageEvent: vi.fn() }));
vi.mock('@/lib/message-mentions-server', () => ({ resolveMessageMentions: async () => [] }));
vi.mock('@/lib/i18n/request-locale', () => ({ localeFromRequest: async () => 'tr' }));

import * as db from '@lobbyforge/db';
import { buildGuestSessionCookie } from '@/lib/guest-session';
import { GET, POST } from '../route';
import { GET as GET_ONE } from '../[messageId]/route';

const SECRET = 's'.repeat(40);
const UID = '33333333-3333-4333-8333-333333333333';
const ADA = '33333333-3333-4333-8333-333333333334';
const TROLL = '33333333-3333-4333-8333-333333333335';
const SERVER = '44444444-4444-4444-8444-444444444444';
const CHANNEL = '55555555-5555-4555-8555-555555555555';
const FILE = '77777777-7777-4777-8777-777777777777';
const TARGET = '66666666-6666-4666-8666-666666666666';

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, channelId: CHANNEL, userId: ADA, botId: null, content: 'hi', metadata: {}, replyToId: null,
  createdAt: new Date('2027-01-01T10:00:00Z'), editedAt: null, deletedAt: null, ...over,
});
const preview = (id: string, over: Record<string, unknown> = {}) => ({
  id, userId: ADA, botId: null, metadata: {}, content: 'original', deleted: false, authorName: 'Ada', hasAttachments: false, ...over,
});
const file = { id: FILE, filename: 'a.png', mimeType: 'image/png', sizeBytes: 9, width: 3, height: 2 };
const fileJson = { ...file, url: `/api/servers/${SERVER}/channels/${CHANNEL}/attachments/${FILE}` };

async function call(handler: unknown, body?: unknown, messageId?: string) {
  const cookie = `lf_guest=${buildGuestSessionCookie({ gid: 'g_'.padEnd(34, 'b'), uid: UID, name: 'M' }, SECRET).raw}`;
  const res = await (handler as (req: Request, ctx: unknown) => Promise<Response>)(
    new Request('https://c.example/x', { method: body ? 'POST' : 'GET', headers: { cookie }, ...(body ? { body: JSON.stringify(body) } : {}) }),
    { params: Promise.resolve({ id: SERVER, channelId: CHANNEL, messageId }) }
  );
  return { status: res.status, body: (await res.json()) as { code?: string; message: Record<string, unknown>; messages: Array<Record<string, unknown>> } };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('LOBBYFORGE_SESSION_SECRET', SECRET);
  h.access.mockResolvedValue({ ok: true, context: { server: { ownerUserId: ADA }, channel: { id: CHANNEL, type: 'text' } } });
  h.moderate.mockResolvedValue({ action: 'allow' });
  vi.mocked(db.logAction).mockResolvedValue(undefined as never);
  vi.mocked(db.getActiveMemberTimeout).mockResolvedValue(null);
  vi.mocked(db.getBlockedUserIds).mockResolvedValue(new Set([TROLL]));
  vi.mocked(db.listReactionsForMessages).mockResolvedValue(new Map([['m1', [{ emoji: '👍', count: 1, me: true }]], ['m2', [{ emoji: '👎', count: 9, me: false }]]]));
  vi.mocked(db.listAttachmentsForMessages).mockResolvedValue(new Map([['m1', [file]], ['m2', [file]]]) as never);
  vi.mocked(db.listReplyPreviews).mockResolvedValue(new Map());
  vi.mocked(db.createMessage).mockImplementation(async (_db, input) => row('new', input as never) as never);
  vi.mocked(db.createMessageWithAttachments).mockImplementation(
    async (_db, input) => ({ message: row('new', { ...input, attachmentIds: undefined }), attachments: [file] }) as never
  );
});

describe('the list', () => {
  it('attaches everything with one query per feature; a blocked author’s message is a bare placeholder', async () => {
    vi.mocked(db.listMessagesForChannel).mockResolvedValue([
      row('m1', { replyToId: 'r1' }),
      row('m2', { userId: TROLL, replyToId: 'r2', metadata: { $pinnedAt: 'then', $pinnedBy: ADA, mentions: [{ userId: UID, text: 'M' }] } }),
      row('m3', { replyToId: 'gone' }),
    ] as never);
    vi.mocked(db.listReplyPreviews).mockResolvedValue(new Map([['r1', preview('r1', { hasAttachments: true })]]) as never);
    const { messages } = (await call(GET)).body;
    expect(messages[0]).toMatchObject({
      blocked: false,
      replyToId: 'r1',
      replyTo: { id: 'r1', userId: ADA, authorName: 'Ada', content: 'original', hasAttachments: true },
      reactions: [{ emoji: '👍', count: 1, me: true }],
      attachments: [fileJson],
    });
    expect(messages[1]).toMatchObject({
      blocked: true, userId: null, replyToId: null, replyTo: null, reactions: [], attachments: [], metadata: { $pinnedAt: 'then' },
    });
    expect(JSON.stringify(messages[1])).not.toContain(TROLL);
    expect(messages[2]).toMatchObject({ replyToId: 'gone', replyTo: null, reactions: [], attachments: [] });
    expect(vi.mocked(db.listReplyPreviews).mock.calls).toEqual([[{}, { serverId: SERVER, messageIds: ['r1', 'gone'] }]]);
    expect(vi.mocked(db.listReactionsForMessages).mock.calls).toEqual([[{}, ['m1', 'm3'], UID]]);
    expect(vi.mocked(db.listAttachmentsForMessages).mock.calls).toEqual([[{}, ['m1', 'm3']]]);
  });

  it('a reply to a blocked or deleted message says so and nothing more; bots and webhooks are named', async () => {
    vi.mocked(db.listMessagesForChannel).mockResolvedValue(['a', 'b', 'c', 'd'].map((id) => row(id, { replyToId: `to-${id}` })) as never);
    vi.mocked(db.listReplyPreviews).mockResolvedValue(
      new Map([
        ['to-a', preview('to-a', { userId: TROLL, authorName: 'Troll', content: 'insult', hasAttachments: true })],
        ['to-b', preview('to-b', { userId: TROLL, authorName: 'Troll', content: '', deleted: true })],
        ['to-c', preview('to-c', { userId: null, authorName: null, metadata: { webhook: { id: 'w', name: 'CI' } } })],
        ['to-d', preview('to-d', { userId: null, authorName: null, content: '🙂'.repeat(250), botId: 'x', metadata: { bot: { id: 'x', name: 'Robo', type: 'custom' } } })],
      ]) as never
    );
    const { messages } = (await call(GET)).body;
    expect(messages.map((m) => m.replyTo)).toEqual([
      { id: 'to-a', userId: null, authorName: null, content: '', blocked: true },
      { id: 'to-b', userId: null, authorName: null, content: '', deleted: true },
      { id: 'to-c', userId: null, authorName: 'CI', content: 'original' },
      { id: 'to-d', userId: null, authorName: 'Robo', content: '🙂'.repeat(200) },
    ]);
  });

  it('one message by id is masked like in the list', async () => {
    vi.mocked(db.getMessageById).mockResolvedValue(row('m2', { userId: TROLL, content: 'insult' }) as never);
    const { message } = (await call(GET_ONE, undefined, 'm2')).body;
    expect(message).toMatchObject({ blocked: true, userId: null, reactions: [], attachments: [] });
    expect(JSON.stringify(message)).not.toContain('insult');
  });
});

describe('posting', () => {
  it('images without words: claimed in the same write, answered and broadcast', async () => {
    const { status, body } = await call(POST, { content: '  ', attachmentIds: [FILE.toUpperCase()] });
    expect(status).toBe(201);
    expect(vi.mocked(db.createMessageWithAttachments).mock.calls[0]![1]).toMatchObject({ userId: UID, channelId: CHANNEL, content: '', attachmentIds: [FILE] });
    expect(body.message).toMatchObject({ id: 'new', content: '', replyTo: null, reactions: [], attachments: [fileJson] });
    expect(h.publish.mock.calls[0]![0].message).toMatchObject({ content: '', replyTo: null, reactions: [], attachments: [fileJson] });
  });

  it('a reply: the writer’s own view masks a blocked author, the broadcast lets each client decide', async () => {
    vi.mocked(db.listReplyPreviews).mockResolvedValue(new Map([[TARGET, preview(TARGET, { userId: TROLL, authorName: 'Troll' })]]) as never);
    const { body } = await call(POST, { content: 'no', replyToId: TARGET });
    expect(body.message.replyTo).toEqual({ id: TARGET, userId: null, authorName: null, content: '', blocked: true });
    expect(h.publish.mock.calls[0]![0].message.replyTo).toEqual({ id: TARGET, userId: TROLL, authorName: 'Troll', content: 'original' });
    expect(db.createMessageWithAttachments).not.toHaveBeenCalled();
  });

  it('a failing preview does not fail a message that is stored', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(db.listReplyPreviews).mockRejectedValue(new Error('db'));
    expect(await call(POST, { content: 'hey', replyToId: TARGET })).toMatchObject({ status: 201, body: { message: { replyToId: TARGET, replyTo: null } } });
    expect(h.publish).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it.each([
    ['nothing at all', {}],
    ['empty words, no image', { content: '', attachmentIds: [] }],
    ['only spaces', { content: '   ' }],
    ['five images', { attachmentIds: Array.from({ length: 5 }, (_, i) => `77777777-7777-4777-8777-77777777777${i}`) }],
    ['one image twice', { attachmentIds: [FILE, FILE.toUpperCase()] }],
    ['a made-up id', { attachmentIds: ['../x'] }],
  ])('400 for %s', async (_name, body) => {
    expect((await call(POST, body)).status).toBe(400);
    expect(db.createMessage).not.toHaveBeenCalled();
    expect(db.createMessageWithAttachments).not.toHaveBeenCalled();
  });

  it('400 invalid_attachment when an upload cannot be claimed — nothing is broadcast', async () => {
    vi.mocked(db.createMessageWithAttachments).mockRejectedValue(Object.assign(new Error('x'), { code: 'invalid_attachment' }));
    expect(await call(POST, { content: 'look', attachmentIds: [FILE] })).toMatchObject({ status: 400, body: { code: 'invalid_attachment' } });
    expect(h.publish).not.toHaveBeenCalled();
  });
});
