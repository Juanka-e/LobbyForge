/**
 * POST /api/servers/{id}/channels/{channelId}/attachments — upload one image
 * for a message (docs/MESSAGES.md "Attachments").
 *
 * The body is the image itself, `Content-Type: image/…`, its name
 * URI-encoded in `X-Filename`. The gates are those of sending a message,
 * plus those of storing an image: no guests, a verified email, the chat
 * image quota and the daily upload budget. Where a photo was taken, and
 * everything else it says about its owner, is removed first. What it is, is read from its content
 * — the declared type only has to be one of the four — and that is how it
 * is stored and served.
 *
 * The answer describes an upload nobody else can see yet; posting a message
 * with its id shows it.
 */
import { NextResponse } from 'next/server';
import { createAttachment, getActiveMemberTimeout } from '@lobbyforge/db';
import { requireMaterializedSession } from '@/lib/api-auth';
import { attachmentFilename, attachmentJson, sweepUnpostedAttachments } from '@/lib/chat-attachments';
import { getDb } from '@/lib/db';
import { stripImageMetadata } from '@/lib/image-metadata';
import { ATTACHMENT_LIMITS, checkImageBytes, IMAGE_FORMAT_MIME } from '@/lib/image-validation';
import { requireVerifiedEmail } from '@/lib/mail/verification';
import { authorizeChannelMessageAccess } from '@/lib/message-authorization';
import { isGuid } from '@/lib/readable-channels';
import { withApiSecurity } from '@/lib/security-headers';
import { consumeUploadBudget } from '@/lib/upload-budget';
import { checkChatImageQuota, quotaExceededResponse, refuseGuestImageUpload } from '@/lib/upload-quota';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ACCEPTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']);
const noStore = { 'Cache-Control': 'no-store' };

function refuse(status: number, code: string, error: string, extra: Record<string, unknown> = {}): NextResponse {
  return NextResponse.json({ error, code, ...extra }, { status, headers: noStore });
}

async function handlePost(req: Request, ctx: { params: Promise<{ id: string; channelId: string }> }): Promise<NextResponse> {
  const { id: serverId, channelId } = await ctx.params;
  const session = requireMaterializedSession(req);
  if (!session.ok) return session.response;
  const uid = session.session.uid;
  if (!isGuid(serverId) || !isGuid(channelId)) return refuse(404, 'channel_not_found', 'Channel not found');

  try {
    const unverified = await requireVerifiedEmail(uid, 'upload');
    if (unverified) return unverified;
    const access = await authorizeChannelMessageAccess({ userId: uid, serverId, channelId, operation: 'send' });
    if (!access.ok) return access.response;
    const guest = await refuseGuestImageUpload(uid);
    if (guest) return guest;
    const until = await getActiveMemberTimeout(getDb(), serverId, uid);
    if (until) return refuse(403, 'timed_out', 'You are timed out in this server', { until: until.toISOString() });

    const declared = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!ACCEPTED_TYPES.has(declared)) {
      return refuse(415, 'unsupported_image_type', 'Send a PNG, JPEG, GIF or WebP image');
    }
    const sent = Buffer.from(await req.arrayBuffer());
    const check = checkImageBytes(sent, ATTACHMENT_LIMITS);
    if (!check.ok || !check.format) {
      if (check.reason === 'size') return refuse(413, 'payload_too_large', check.error ?? 'Image is too large');
      return refuse(
        400,
        check.reason === 'dimensions' ? 'image_dimensions' : 'invalid_image',
        check.error ?? 'Invalid image'
      );
    }

    sweepUnpostedAttachments();
    // Before the file is taken apart: a refusal has to stay cheap.
    const quota = await checkChatImageQuota(uid, sent.length);
    if (!quota.ok) return quotaExceededResponse(quota);

    const clean = stripImageMetadata(sent, check.format);
    if (!clean) return refuse(400, 'invalid_image', 'Invalid image');
    const { bytes, sideways } = clean;
    const [width, height] = sideways ? [check.height, check.width] : [check.width, check.height];
    // Last, so a refused upload uses up nothing of the day's budget.
    const overBudget = await consumeUploadBudget(req, bytes.length);
    if (overBudget) return overBudget;

    const stored = await createAttachment(getDb(), {
      channelId,
      uploadedBy: uid,
      filename: attachmentFilename(req.headers.get('x-filename'), check.format),
      mimeType: IMAGE_FORMAT_MIME[check.format],
      bytes,
      width: width ?? null,
      height: height ?? null,
      quotaBytes: quota.quotaBytes,
    });
    if (!stored.ok) return quotaExceededResponse({ usedBytes: stored.usedBytes, quotaBytes: quota.quotaBytes });
    return NextResponse.json(
      { attachment: attachmentJson(stored.attachment, { serverId, channelId }) },
      { status: 201, headers: noStore }
    );
  } catch (err) {
    console.error('[attachments] upload failed:', (err as Error).name || 'UnknownError');
    return NextResponse.json({ error: 'Failed to store the image' }, { status: 500 });
  }
}

export const POST = withApiSecurity(handlePost, {
  allowedMethods: ['POST'],
  maxBodyBytes: ATTACHMENT_LIMITS.maxBytes,
  rateLimit: { identifier: 'attachments-create', config: { windowMs: 60_000, maxRequests: 30 } },
});
