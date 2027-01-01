/**
 * GET /api/servers/{id}/messages/search?q=&pinned=&channelId=&before=&limit=
 *
 * Messages of this community that contain every word of `q`, and/or (with
 * `pinned=1`) that are pinned, newest first (docs/MESSAGES.md "Search").
 * Only channels the caller may read; never a deleted message, a blocked
 * author's, or a direct message (those have their own table). A channel the
 * caller cannot read and one that does not exist answer alike.
 */
import { NextResponse } from 'next/server';
import { getBlockedUserIds, pgErrorCode, searchMessages } from '@lobbyforge/db';
import { requireMaterializedSession } from '@/lib/api-auth';
import { authorNames, messagesForViewer, requestTranslator, type MessageViewer } from '@/lib/chat-message-view';
import { getDb } from '@/lib/db';
import { resolveReadableChannels } from '@/lib/readable-channels';
import { withApiSecurity } from '@/lib/security-headers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 100;
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 50;

const noStore = { 'Cache-Control': 'no-store' };

function refuse(status: number, code: string, error: string): NextResponse {
  return NextResponse.json({ error, code }, { status, headers: noStore });
}

async function handleGet(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const session = requireMaterializedSession(req);
  if (!session.ok) return session.response;
  const userId = session.session.uid;
  const { id: serverId } = await ctx.params;

  const params = new URL(req.url).searchParams;
  const pinned = params.get('pinned') === '1';
  const query = (params.get('q') ?? '').normalize('NFC').trim();
  const length = Array.from(query).length;
  if (length > MAX_QUERY_LENGTH || (length < MIN_QUERY_LENGTH && !(pinned && length === 0))) {
    return refuse(400, 'invalid_query', `Search for ${MIN_QUERY_LENGTH} to ${MAX_QUERY_LENGTH} characters`);
  }
  const beforeParam = params.get('before');
  const before = beforeParam ? new Date(beforeParam) : undefined;
  if (before && Number.isNaN(before.getTime())) return refuse(400, 'invalid_cursor', 'Invalid `before` cursor');
  const limitParam = params.get('limit');
  const limit = limitParam ? Number(limitParam) : DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) return refuse(400, 'invalid_limit', 'Invalid `limit`');

  try {
    const readable = await resolveReadableChannels({ userId, serverId });
    if (!readable.ok) return readable.response;
    if (!readable.mayRead) return refuse(403, 'read_history_forbidden', 'You may not read message history here');
    const only = params.get('channelId')?.toLowerCase();
    const channels = only ? readable.channels.filter((channel) => channel.id === only) : readable.channels;
    if (only && channels.length === 0) return refuse(404, 'channel_not_found', 'Channel not found');

    const blockedIds = await getBlockedUserIds(getDb(), userId);
    const { messages: rows, hasMore } = await searchMessages(getDb(), {
      channelIds: channels.map((channel) => channel.id),
      terms: [...new Set(query.split(/\s+/).filter(Boolean))],
      pinned,
      excludeUserIds: blockedIds,
      limit: Math.min(limit, MAX_LIMIT),
      ...(before ? { before } : {}),
    });
    const viewer: MessageViewer = { serverId, userId, blockedIds, translator: requestTranslator(req) };
    const [messages, names] = await Promise.all([messagesForViewer(rows, viewer), authorNames(rows, viewer)]);
    const channelNames = new Map(channels.map((channel) => [channel.id, channel.name]));
    return NextResponse.json(
      {
        messages: rows.map((row, index) => ({
          ...messages[index],
          channelName: channelNames.get(row.channelId) ?? '',
          authorName: names.get(row.id) ?? null,
        })),
        hasMore,
      },
      { headers: noStore }
    );
  } catch (err) {
    // 57014: the search ran into its time limit (a huge history without the index).
    if (pgErrorCode(err) === '57014') return refuse(503, 'search_timeout', 'The search took too long. Try a longer or rarer word.');
    console.error('[search] failed:', (err as Error).name || 'UnknownError');
    return NextResponse.json({ error: 'Search failed' }, { status: 500 });
  }
}

export const GET = withApiSecurity(handleGet, {
  allowedMethods: ['GET'],
  rateLimit: { identifier: 'message-search', config: { windowMs: 60_000, maxRequests: 60 } },
});
