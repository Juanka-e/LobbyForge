/**
 * PUT    /api/servers/{id}/channels/{channelId}/messages/{messageId}/reactions/{emoji}
 * DELETE …/reactions/{emoji}
 * GET    …/reactions/{emoji}
 *
 * Add or take back the caller's reaction, or see who reacted
 * (docs/MESSAGES.md "Reactions"). All three need to read the channel.
 * Adding also needs ADD_REACTIONS, a verified email where that is required,
 * and not being timed out. Taking one's own back needs none of it: like
 * deleting one's own message, it adds nothing to the channel.
 *
 * The answer is the message's reactions as the caller sees them; everyone
 * else gets a `reaction_update` with the public counts — only when
 * something changed.
 */
import { NextResponse } from 'next/server';
import {
  addReaction,
  getActiveMemberTimeout,
  getBlockedUserIds,
  getMessageById,
  listReactionUsers,
  MAX_REACTION_EMOJI_PER_MESSAGE,
  removeReaction,
  type MessageRow,
} from '@lobbyforge/db';
import { requireMaterializedSession } from '@/lib/api-auth';
import { publishChatReactionUpdate } from '@/lib/chat-bus';
import { getDb } from '@/lib/db';
import { requireVerifiedEmail } from '@/lib/mail/verification';
import { authorizeChannelMessageAccess } from '@/lib/message-authorization';
import { authorizeServerPermission, CorePermission } from '@/lib/permissions';
import { normalizeReactionEmoji } from '@/lib/reaction-emoji';
import { isGuid } from '@/lib/readable-channels';
import { withApiSecurity } from '@/lib/security-headers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string; channelId: string; messageId: string; emoji: string }>;
}

const noStore = { 'Cache-Control': 'no-store' };

function refuse(status: number, code: string, error: string, extra: Record<string, unknown> = {}): NextResponse {
  return NextResponse.json({ error, code, ...extra }, { status, headers: noStore });
}

const notFound = () => refuse(404, 'message_not_found', 'Message not found');

interface Prepared {
  ok: true;
  uid: string;
  serverId: string;
  channelId: string;
  message: MessageRow;
  emoji: string;
  blockedIds: Set<string>;
  /** The viewer blocked who wrote it: for them it is a placeholder without reactions. */
  authorBlocked: boolean;
}

/** Session, channel read access, the emoji and the message — shared by all three. */
async function prepare(req: Request, ctx: RouteContext): Promise<Prepared | { ok: false; response: NextResponse }> {
  const { id: serverId, channelId, messageId, emoji: segment } = await ctx.params;
  const session = requireMaterializedSession(req);
  if (!session.ok) return session;
  const uid = session.session.uid;
  if (![serverId, channelId, messageId].every(isGuid)) return { ok: false, response: notFound() };

  const access = await authorizeChannelMessageAccess({ userId: uid, serverId, channelId, operation: 'read' });
  if (!access.ok) return access;
  const emoji = normalizeReactionEmoji(segment);
  if (!emoji) return { ok: false, response: refuse(400, 'invalid_emoji', 'A reaction is one Unicode emoji') };
  const message = await getMessageById(getDb(), messageId);
  if (!message || message.channelId !== channelId) return { ok: false, response: notFound() };
  const blockedIds = await getBlockedUserIds(getDb(), uid);
  const authorBlocked = message.userId !== null && blockedIds.has(message.userId);
  return { ok: true, uid, serverId, channelId, message, emoji, blockedIds, authorBlocked };
}

async function change(ready: Prepared, kind: 'add' | 'remove'): Promise<NextResponse> {
  const { uid, serverId, channelId, message, emoji } = ready;
  const run = kind === 'add' ? addReaction : removeReaction;
  const result = await run(getDb(), { messageId: message.id, userId: uid, emoji });
  if (!result.ok) {
    return result.reason === 'not_found'
      ? notFound()
      : refuse(409, 'too_many_reactions', `A message takes at most ${MAX_REACTION_EMOJI_PER_MESSAGE} different emoji`);
  }
  if (result.changed) {
    publishChatReactionUpdate({ serverId, channelId, messageId: message.id, reactions: result.reactions, actorId: uid, at: result.at });
  }
  return NextResponse.json({ reactions: ready.authorBlocked ? [] : result.reactions }, { headers: noStore });
}

async function handlePut(req: Request, ctx: RouteContext): Promise<NextResponse> {
  try {
    const session = requireMaterializedSession(req);
    if (!session.ok) return session.response;
    // docs/EMAIL.md §4.2: an unverified account in `required` mode may read, not do this.
    const unverified = await requireVerifiedEmail(session.session.uid, 'reaction');
    if (unverified) return unverified;
    const ready = await prepare(req, ctx);
    if (!ready.ok) return ready.response;
    const permission = await authorizeServerPermission(ready.uid, ready.serverId, CorePermission.ADD_REACTIONS);
    if (!permission.ok) return refuse(403, 'add_reactions_forbidden', 'You may not add reactions here');
    const until = await getActiveMemberTimeout(getDb(), ready.serverId, ready.uid);
    if (until) return refuse(403, 'timed_out', 'You are timed out in this server', { until: until.toISOString() });
    if (ready.authorBlocked) return refuse(403, 'author_blocked', 'You blocked the author of this message');
    return await change(ready, 'add');
  } catch {
    return NextResponse.json({ error: 'Failed to add the reaction' }, { status: 500 });
  }
}

async function handleDelete(req: Request, ctx: RouteContext): Promise<NextResponse> {
  try {
    const ready = await prepare(req, ctx);
    return ready.ok ? await change(ready, 'remove') : ready.response;
  } catch {
    return NextResponse.json({ error: 'Failed to remove the reaction' }, { status: 500 });
  }
}

async function handleGet(req: Request, ctx: RouteContext): Promise<NextResponse> {
  try {
    const ready = await prepare(req, ctx);
    if (!ready.ok) return ready.response;
    const users = ready.authorBlocked
      ? []
      : await listReactionUsers(getDb(), {
          messageId: ready.message.id,
          emoji: ready.emoji,
          serverId: ready.serverId,
          excludeUserIds: ready.blockedIds,
        });
    return NextResponse.json({ users }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: 'Failed to load who reacted' }, { status: 500 });
  }
}

const rateLimit = { identifier: 'message-reactions', config: { windowMs: 60_000, maxRequests: 90 }, per: 'person' } as const;

export const PUT = withApiSecurity(handlePut, { allowedMethods: ['PUT'], maxBodyBytes: 1024, rateLimit });
export const DELETE = withApiSecurity(handleDelete, { allowedMethods: ['DELETE'], maxBodyBytes: 1024, rateLimit });
export const GET = withApiSecurity(handleGet, {
  allowedMethods: ['GET'],
  rateLimit: { identifier: 'message-reaction-users', config: { windowMs: 60_000, maxRequests: 120 } },
});
