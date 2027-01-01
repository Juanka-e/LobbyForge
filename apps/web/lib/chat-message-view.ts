/**
 * A page of messages as one viewer gets it (docs/MESSAGES.md): what each
 * answers, its reactions, its images and its poll. SERVER ONLY.
 *
 * Every way a message leaves the server goes through here — the list, the
 * single message, the answer to a post or an edit, search, and the lobby's
 * first render — so the block rules cannot differ between them. One query
 * per feature for the whole page, and none for a feature no message uses
 * where that can be told from the rows.
 */
import {
  listAttachmentsForMessages,
  listNamesInServer,
  listReactionsForMessages,
  listReplyPreviews,
  type AttachmentRow,
  type MessageRow,
  type ReplyPreviewRow,
} from '@lobbyforge/db';
import { getDb } from '@/lib/db';
import { botMessageForViewer } from '@/lib/bots/bot-i18n-server';
import { readMessageApp, readMessageWebhook } from '@/lib/bots/interaction-meta';
import { attachmentJson } from '@/lib/chat-attachments';
import { readMessagePollId } from '@/lib/chat-polls';
import { loadPollViewsForMessages, messageJson } from '@/lib/chat-polls-server';
import type { MessageAttachment, MessageReaction, ReplyPreview } from '@/lib/chat/types';
import type { Translator } from '@/lib/i18n/core';
import { translatorFor } from '@/lib/i18n/catalogue';
import { localeFromRequest } from '@/lib/i18n/request-locale';
import { pluginName } from '@/lib/plugin-catalog-text';

const REPLY_PREVIEW_LENGTH = 200;

export interface MessageViewer {
  serverId: string;
  userId: string;
  /** Who this viewer blocked (`getBlockedUserIds`). */
  blockedIds: ReadonlySet<string>;
  /** Only asked for when a bot, a webhook or an app has to be named. */
  translator: () => Promise<Translator>;
}

/** The parts of a message that are looked up, not stored on its row. */
export interface MessageExtras {
  replyToId: string | null;
  replyTo: ReplyPreview | null;
  reactions: MessageReaction[];
  attachments: MessageAttachment[];
}

/** A translator in the language of a request, read only when needed. */
export function requestTranslator(req: Request): () => Promise<Translator> {
  let translator: Promise<Translator> | null = null;
  return () => (translator ??= localeFromRequest(req).then((locale) => translatorFor(locale)));
}

type Authored = Pick<MessageRow, 'userId' | 'botId' | 'metadata' | 'content'>;

/** Written by no member: a bot, a webhook, a game's own line — or someone whose account is gone. */
function needsTranslator(message: Authored): boolean {
  return message.userId === null;
}

/** The name and the text of a message no member wrote, in the viewer's language. */
function machineAuthor(message: Authored, t: Translator): { name: string | null; text: string } {
  const bot = botMessageForViewer(message, t);
  if (bot) return { name: bot.author, text: bot.body };
  const webhook = readMessageWebhook(message);
  if (webhook) return { name: webhook.displayName || t('interactions.webhook.unnamed'), text: message.content };
  const app = readMessageApp(message);
  if (app) return { name: pluginName(app.pluginId, t.locale, app.name), text: message.content };
  return { name: null, text: message.content };
}

function firstCharacters(text: string, length: number): string {
  // By code point, so an emoji is never cut in half.
  return text.length <= length ? text : Array.from(text).slice(0, length).join('');
}

/** A reply's preview for one viewer. A blocked author stays unnamed, as in the list. */
function replyPreview(row: ReplyPreviewRow, blockedIds: ReadonlySet<string>, t: Translator | null): ReplyPreview {
  const hidden = { id: row.id, userId: null, authorName: null, content: '' };
  if (row.deleted) return { ...hidden, deleted: true };
  if (row.userId && blockedIds.has(row.userId)) return { ...hidden, blocked: true };
  const machine = t && needsTranslator(row) ? machineAuthor(row, t) : null;
  return {
    id: row.id,
    userId: row.userId,
    authorName: machine ? machine.name : row.authorName,
    content: firstCharacters(machine ? machine.text : row.content, REPLY_PREVIEW_LENGTH),
    ...(row.hasAttachments ? { hasAttachments: true as const } : {}),
  };
}

async function loadReplyPreviews(
  ids: readonly string[],
  viewer: Pick<MessageViewer, 'serverId' | 'blockedIds' | 'translator'>
): Promise<Map<string, ReplyPreview>> {
  if (ids.length === 0) return new Map();
  const rows = await listReplyPreviews(getDb(), { serverId: viewer.serverId, messageIds: ids });
  const t = [...rows.values()].some(needsTranslator) ? await viewer.translator() : null;
  return new Map([...rows].map(([id, row]) => [id, replyPreview(row, viewer.blockedIds, t)]));
}

const isBlocked = (row: Pick<MessageRow, 'userId'>, viewer: Pick<MessageViewer, 'blockedIds'>): boolean =>
  row.userId !== null && viewer.blockedIds.has(row.userId);

const noExtras = (): MessageExtras => ({ replyToId: null, replyTo: null, reactions: [], attachments: [] });

/**
 * Replies, reactions and images for a page of messages of one server, keyed
 * by message id — every row has an entry. A blocked author's message gets
 * none of them: only its placeholder is left.
 */
export async function loadMessageExtras(
  rows: readonly MessageRow[],
  viewer: MessageViewer
): Promise<Map<string, MessageExtras>> {
  const visible = rows.filter((row) => !isBlocked(row, viewer));
  const ids = visible.map((row) => row.id);
  const replyIds = visible.flatMap((row) => (row.replyToId ? [row.replyToId] : []));
  const [replies, reactions, attachments] = await Promise.all([
    loadReplyPreviews(replyIds, viewer),
    listReactionsForMessages(getDb(), ids, viewer.userId),
    listAttachmentsForMessages(getDb(), ids),
  ]);
  const out = new Map<string, MessageExtras>(rows.map((row) => [row.id, noExtras()]));
  for (const row of visible) {
    out.set(row.id, {
      replyToId: row.replyToId,
      replyTo: row.replyToId ? (replies.get(row.replyToId) ?? null) : null,
      reactions: reactions.get(row.id) ?? [],
      attachments: (attachments.get(row.id) ?? []).map((file) =>
        attachmentJson(file, { serverId: viewer.serverId, channelId: row.channelId })
      ),
    });
  }
  return out;
}

/** What a blocked author's message keeps: that it is there, and whether it is pinned. */
function pinOnly(metadata: Record<string, unknown>): Record<string, unknown> {
  return '$pinnedAt' in metadata ? { $pinnedAt: metadata.$pinnedAt } : {};
}

/** A page of messages as the messages API returns it to this viewer, order kept. */
export async function messagesForViewer(
  rows: readonly MessageRow[],
  viewer: MessageViewer
): Promise<Array<Record<string, unknown>>> {
  const visible = rows.filter((row) => !isBlocked(row, viewer));
  const [extras, polls] = await Promise.all([
    loadMessageExtras(rows, viewer),
    loadPollViewsForMessages(visible, viewer.userId),
  ]);
  return rows.map((row) => {
    // `poll` is present on poll messages only (null when it is gone or hidden).
    const isPoll = readMessagePollId(row.metadata) !== null;
    if (isBlocked(row, viewer)) {
      // security-review AUTHZ-009: the blocked author's words, name and
      // everything hanging off them never reach the client. The row stays
      // so the conversation still makes sense.
      return {
        ...messageJson(row),
        blocked: true,
        userId: null,
        content: '🚫 Blocked user — message hidden.',
        metadata: pinOnly(row.metadata),
        ...noExtras(),
        ...(isPoll ? { poll: null } : {}),
      };
    }
    return {
      ...messageJson(row),
      blocked: false,
      ...extras.get(row.id),
      ...(isPoll ? { poll: polls.get(row.id) ?? null } : {}),
    };
  });
}

/**
 * A message that was stored a moment ago: nobody has reacted, its images are
 * known, and only what it answers is looked up. `own` is the writer's view,
 * `broadcast` the one for everyone in the channel (nobody's blocks applied —
 * see `ChatMessagePayload.replyTo`).
 */
export async function newMessageExtras(
  row: MessageRow,
  files: readonly AttachmentRow[],
  viewer: MessageViewer
): Promise<{ own: MessageExtras; broadcast: Omit<MessageExtras, 'replyToId'> }> {
  const attachments = files.map((file) => attachmentJson(file, { serverId: viewer.serverId, channelId: row.channelId }));
  let own: ReplyPreview | null = null;
  let everyone: ReplyPreview | null = null;
  if (row.replyToId) {
    try {
      const target = (await listReplyPreviews(getDb(), { serverId: viewer.serverId, messageIds: [row.replyToId] })).get(row.replyToId);
      if (target) {
        const t = needsTranslator(target) ? await viewer.translator() : null;
        own = replyPreview(target, viewer.blockedIds, t);
        everyone = replyPreview(target, new Set(), t);
      }
    } catch (err) {
      // The message is stored: failing now would make its writer send it twice.
      console.warn(`[chat] reply preview failed for ${row.id}: ${(err as Error).name}`);
    }
  }
  return {
    own: { replyToId: row.replyToId, replyTo: own, reactions: [], attachments },
    broadcast: { replyTo: everyone, reactions: [], attachments },
  };
}

/** Who wrote each message, by the name the viewer sees (search results). Null: an account that is gone. */
export async function authorNames(
  rows: readonly MessageRow[],
  viewer: Pick<MessageViewer, 'serverId' | 'translator'>
): Promise<Map<string, string | null>> {
  const names = await listNamesInServer(getDb(), viewer.serverId, rows.flatMap((row) => (row.userId ? [row.userId] : [])));
  const t = rows.some(needsTranslator) ? await viewer.translator() : null;
  return new Map(
    rows.map((row) => [row.id, row.userId ? (names.get(row.userId) ?? null) : t ? machineAuthor(row, t).name : null])
  );
}
