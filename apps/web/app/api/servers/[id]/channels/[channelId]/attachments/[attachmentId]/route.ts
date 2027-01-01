/**
 * GET /api/servers/{id}/channels/{channelId}/attachments/{attachmentId} —
 * an image posted in chat (docs/MESSAGES.md "Attachments").
 *
 * Readable by whoever may read the message it was posted in: the same
 * channel check, and not when the viewer blocked its author. Before it is
 * posted only its uploader sees it. Deleted message, other channel, blocked
 * author, someone else's unposted upload: one plain 404.
 *
 * Decided before the bytes are read. The cache is the viewer's own and
 * short, then asks again (`If-None-Match`): access can be taken away.
 */
import { NextResponse } from 'next/server';
import { getAttachmentAccess, getAttachmentBytes, isUserBlocked, UNPOSTED_ATTACHMENT_TTL_MS } from '@lobbyforge/db';
import { requireMaterializedSession } from '@/lib/api-auth';
import { getDb } from '@/lib/db';
import { IMAGE_FORMAT_MIME } from '@/lib/image-validation';
import { authorizeChannelMessageAccess } from '@/lib/message-authorization';
import { isGuid } from '@/lib/readable-channels';
import { withApiSecurity } from '@/lib/security-headers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SERVED_TYPES = new Set<string>(Object.values(IMAGE_FORMAT_MIME));

function notFound(): NextResponse {
  return NextResponse.json(
    { error: 'Attachment not found', code: 'attachment_not_found' },
    { status: 404, headers: { 'Cache-Control': 'no-store' } }
  );
}

async function handleGet(
  req: Request,
  ctx: { params: Promise<{ id: string; channelId: string; attachmentId: string }> }
): Promise<NextResponse> {
  const { id: serverId, channelId, attachmentId } = await ctx.params;
  const session = requireMaterializedSession(req);
  if (!session.ok) return session.response;
  const uid = session.session.uid;
  if (![serverId, channelId, attachmentId].every(isGuid)) return notFound();

  try {
    const access = await authorizeChannelMessageAccess({ userId: uid, serverId, channelId, operation: 'read' });
    if (!access.ok) return access.response;

    const file = await getAttachmentAccess(getDb(), attachmentId);
    if (!file || file.channelId !== channelId || !SERVED_TYPES.has(file.mimeType)) return notFound();
    if (file.message) {
      const { channelId: postedIn, deletedAt, userId } = file.message;
      if (postedIn !== channelId || deletedAt) return notFound();
      if (userId && userId !== uid && (await isUserBlocked(getDb(), uid, userId))) return notFound();
    } else if (file.uploadedBy !== uid || Date.now() - file.createdAt.getTime() > UNPOSTED_ATTACHMENT_TTL_MS) {
      return notFound();
    }

    const headers: Record<string, string> = {
      'Cache-Control': 'private, max-age=300, must-revalidate',
      // The bytes of an id never change.
      ETag: `"${file.id}"`,
      'X-Content-Type-Options': 'nosniff',
    };
    if (req.headers.get('if-none-match')?.includes(headers.ETag!)) return new NextResponse(null, { status: 304, headers });

    const bytes = await getAttachmentBytes(getDb(), file.id);
    if (!bytes) return notFound();
    // A view over the Buffer — no second multi-MB copy.
    const body = new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
    return new NextResponse(body, {
      status: 200,
      headers: {
        ...headers,
        'Content-Type': file.mimeType,
        'Content-Length': String(bytes.length),
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
        // Opened directly, the response is a sandboxed document that can
        // load and run nothing.
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  } catch (err) {
    console.error('[attachments] read failed:', (err as Error).name || 'UnknownError');
    return NextResponse.json({ error: 'Failed to load the image' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}

export const GET = withApiSecurity(handleGet, {
  allowedMethods: ['GET'],
  // One page of messages can hold 200 images.
  rateLimit: { identifier: 'attachments-get', config: { windowMs: 60_000, maxRequests: 1200 } },
});
