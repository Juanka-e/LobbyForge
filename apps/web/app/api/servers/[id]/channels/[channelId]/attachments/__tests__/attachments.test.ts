/** docs/MESSAGES.md "Attachments" — uploading an image for a message, and reading it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@lobbyforge/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, typeof value === 'function' ? vi.fn(async () => null) : value]));
});
const h = vi.hoisted(() => ({ access: vi.fn(), verified: vi.fn(), guest: vi.fn(), quota: vi.fn(), budget: vi.fn() }));
vi.mock('@/lib/db', () => ({ getDb: () => ({}) }));
vi.mock('@/lib/security-headers', () => ({ withApiSecurity: (handler: unknown) => handler }));
vi.mock('@/lib/message-authorization', () => ({ authorizeChannelMessageAccess: h.access }));
vi.mock('@/lib/mail/verification', () => ({ requireVerifiedEmail: h.verified }));
vi.mock('@/lib/upload-budget', () => ({ consumeUploadBudget: h.budget }));
vi.mock('@/lib/upload-quota', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/upload-quota')>()),
  refuseGuestImageUpload: h.guest,
  checkChatImageQuota: h.quota,
}));

import * as db from '@lobbyforge/db';
import { buildGuestSessionCookie } from '@/lib/guest-session';
import { POST } from '../route';
import { GET } from '../[attachmentId]/route';

const SECRET = 's'.repeat(40);
const UID = '33333333-3333-4333-8333-333333333333';
const OTHER = '33333333-3333-4333-8333-333333333334';
const SERVER = '44444444-4444-4444-8444-444444444444';
const CHANNEL = '55555555-5555-4555-8555-555555555555';
const FILE = '77777777-7777-4777-8777-777777777777';
const QUOTA = 24 * 1024 * 1024;

const cookie = () => `lf_guest=${buildGuestSessionCookie({ gid: 'g_'.padEnd(34, 'b'), uid: UID, name: 'M' }, SECRET).raw}`;

function png(width: number, height: number, extra = 0): Buffer {
  const head = Buffer.alloc(33 + extra);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head);
  head.writeUInt32BE(13, 8);
  head.write('IHDR', 12, 'ascii');
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return head;
}

async function upload(body: Buffer | string, headers: Record<string, string> = {}) {
  const res = await (POST as unknown as (req: Request, ctx: unknown) => Promise<Response>)(
    new Request('https://c.example/x', {
      method: 'POST',
      headers: { cookie: cookie(), 'content-type': 'image/png', ...headers },
      body: typeof body === 'string' ? body : new Uint8Array(body),
    }),
    { params: Promise.resolve({ id: SERVER, channelId: CHANNEL }) }
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const read = (headers: Record<string, string> = {}, attachmentId = FILE) =>
  (GET as unknown as (req: Request, ctx: unknown) => Promise<Response>)(
    new Request('https://c.example/x', { headers: { cookie: cookie(), ...headers } }),
    { params: Promise.resolve({ id: SERVER, channelId: CHANNEL, attachmentId }) }
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('LOBBYFORGE_SESSION_SECRET', SECRET);
  h.access.mockResolvedValue({ ok: true, context: {} });
  for (const gate of [h.verified, h.guest, h.budget]) gate.mockResolvedValue(null);
  h.quota.mockResolvedValue({ ok: true, usedBytes: 0, quotaBytes: QUOTA });
  vi.mocked(db.getActiveMemberTimeout).mockResolvedValue(null);
  vi.mocked(db.createAttachment).mockImplementation(async (_db, input) => ({
    ok: true,
    attachment: { id: FILE, filename: input.filename, mimeType: input.mimeType, sizeBytes: input.bytes.length, width: input.width, height: input.height } as never,
  }));
});

describe('POST', () => {
  it('stores the bytes with what the content says, and answers with a same-origin url', async () => {
    const bytes = png(640, 480);
    const { status, body } = await upload(bytes, { 'content-type': 'image/jpeg', 'x-filename': encodeURIComponent('tatil fotoğrafı.jpg') });
    expect(status).toBe(201);
    expect(body).toEqual({
      attachment: {
        id: FILE,
        filename: 'tatil fotoğrafı.jpg.png',
        mimeType: 'image/png',
        sizeBytes: 33,
        width: 640,
        height: 480,
        url: `/api/servers/${SERVER}/channels/${CHANNEL}/attachments/${FILE}`,
      },
    });
    const input = vi.mocked(db.createAttachment).mock.calls[0]![1];
    expect(input).toMatchObject({ channelId: CHANNEL, uploadedBy: UID, quotaBytes: QUOTA });
    expect(Buffer.compare(input.bytes, bytes)).toBe(0);
    expect(h.access).toHaveBeenCalledWith({ userId: UID, serverId: SERVER, channelId: CHANNEL, operation: 'send' });
  });

  it.each([
    ['an SVG by type', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml', 415, 'unsupported_image_type'],
    ['JSON', '{}', 'application/json', 415, 'unsupported_image_type'],
    ['an SVG that says PNG', '<svg onload="alert(1)"/>', 'image/png', 400, 'invalid_image'],
    ['nothing', '', 'image/png', 400, 'invalid_image'],
    ['too many pixels', png(10_000, 10_000), 'image/png', 400, 'image_dimensions'],
    ['over 8 MB', png(10, 10, 8 * 1024 * 1024), 'image/png', 413, 'payload_too_large'],
  ])('refuses %s', async (_name, body, type, status, code) => {
    expect(await upload(body, { 'content-type': type })).toMatchObject({ status, body: { code } });
    expect(h.budget).not.toHaveBeenCalled();
    expect(db.createAttachment).not.toHaveBeenCalled();
  });

  it('refuses a timed-out member, a guest, and whoever may not send here', async () => {
    vi.mocked(db.getActiveMemberTimeout).mockResolvedValueOnce(new Date());
    expect(await upload(png(1, 1))).toMatchObject({ status: 403, body: { code: 'timed_out' } });
    h.guest.mockResolvedValueOnce(NextResponse.json({ code: 'guest_upload_forbidden' }, { status: 403 }));
    expect(await upload(png(1, 1))).toMatchObject({ status: 403, body: { code: 'guest_upload_forbidden' } });
    h.access.mockResolvedValueOnce({ ok: false, response: NextResponse.json({}, { status: 403 }) });
    expect((await upload(png(1, 1))).status).toBe(403);
    expect(db.createAttachment).not.toHaveBeenCalled();
  });

  it('413 image_quota_exceeded before and during the write, 429 over the daily budget', async () => {
    h.quota.mockResolvedValueOnce({ ok: false, usedBytes: QUOTA, quotaBytes: QUOTA });
    expect(await upload(png(1, 1))).toMatchObject({ status: 413, body: { code: 'image_quota_exceeded' } });
    vi.mocked(db.createAttachment).mockResolvedValueOnce({ ok: false, reason: 'quota', usedBytes: QUOTA });
    expect(await upload(png(1, 1))).toMatchObject({ status: 413, body: { code: 'image_quota_exceeded' } });
    h.budget.mockResolvedValueOnce(NextResponse.json({ code: 'upload_budget_exceeded' }, { status: 429 }));
    expect(await upload(png(1, 1))).toMatchObject({ status: 429, body: { code: 'upload_budget_exceeded' } });
  });
});

describe('GET', () => {
  const access = (over: Record<string, unknown> = {}) => ({
    id: FILE,
    channelId: CHANNEL,
    uploadedBy: OTHER,
    filename: 'tatil "x"\r\n.png',
    mimeType: 'image/png',
    createdAt: new Date(),
    message: { id: 'm', channelId: CHANNEL, userId: OTHER, deletedAt: null },
    ...over,
  });

  beforeEach(() => {
    vi.mocked(db.getAttachmentAccess).mockResolvedValue(access() as never);
    vi.mocked(db.getAttachmentBytes).mockResolvedValue(Buffer.from([0, 1, 255]));
    vi.mocked(db.isUserBlocked).mockResolvedValue(false);
  });

  it('serves the exact bytes, inert and only in the viewer’s own cache', async () => {
    const res = await read();
    expect(res.status).toBe(200);
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0, 1, 255]);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      'content-type': 'image/png',
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=300, must-revalidate',
      'content-disposition': "inline; filename*=UTF-8''tatil%20%22x%22%0D%0A.png",
      'content-security-policy': "default-src 'none'; sandbox",
    });
    const again = await read({ 'if-none-match': res.headers.get('etag')! });
    expect(again.status).toBe(304);
    expect(db.getAttachmentBytes).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['it does not exist', null],
    ['it belongs to another channel', access({ channelId: SERVER })],
    ['its message was deleted', access({ message: { id: 'm', channelId: CHANNEL, userId: OTHER, deletedAt: new Date() } })],
    ['it is someone else’s and not posted', access({ message: null })],
    ['it is the viewer’s own, not posted, and expired', access({ message: null, uploadedBy: UID, createdAt: new Date(Date.now() - 25 * 3600_000) })],
    ['its type is not an image type', access({ mimeType: 'text/html' })],
  ])('404 when %s — also with a matching ETag', async (_name, row) => {
    vi.mocked(db.getAttachmentAccess).mockResolvedValue(row as never);
    const res = await read({ 'if-none-match': `"${FILE}"` });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: 'attachment_not_found' });
    expect(db.getAttachmentBytes).not.toHaveBeenCalled();
  });

  it('404 when the viewer blocked its author; the uploader sees it before it is posted', async () => {
    vi.mocked(db.isUserBlocked).mockResolvedValue(true);
    expect((await read()).status).toBe(404);
    expect(db.isUserBlocked).toHaveBeenCalledWith({}, UID, OTHER);
    vi.mocked(db.getAttachmentAccess).mockResolvedValue(access({ message: null, uploadedBy: UID }) as never);
    expect((await read()).status).toBe(200);
  });

  it('asks for channel access before anything else', async () => {
    h.access.mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 404 }) });
    expect((await read()).status).toBe(404);
    expect(db.getAttachmentAccess).not.toHaveBeenCalled();
    expect((await read({}, 'nope')).status).toBe(404);
  });
});
