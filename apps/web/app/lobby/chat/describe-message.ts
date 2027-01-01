import { botDisplayName, localizeBotMessage } from '@/lib/bots/bot-i18n';
import { readMessageApp, readMessageInteraction, readMessageWebhook } from '@/lib/bots/interaction-meta';
import { formatMessageTimestamp } from '@/lib/chat-time';
import { asChatPollView } from '@/lib/chat-polls';
import { asAttachments, asReactions, asReplyPreview } from '@/lib/chat/payload';
import type { ChatMessage, MessageBot } from '@/lib/chat/types';
import type { Translator } from '@/lib/i18n/core';
import { readMessageMentions } from '@/lib/mentions';
import { pluginName } from '@/lib/plugin-catalog-text';

/**
 * A message as the API, the realtime feed or the composer's echo delivers
 * it → a row in this viewer's language. The newer fields (replies,
 * reactions, attachments) may be missing: see lib/chat/payload.ts.
 */
export interface ApiMessage {
  id: string;
  /** null when a bot, a webhook or an app wrote it, or its author is gone. */
  userId: string | null;
  botId?: string | null;
  content: string;
  createdAt: string;
  editedAt?: string | null;
  metadata?: Record<string, unknown> | null;
  blocked?: boolean;
  bot?: unknown;
  poll?: unknown;
  replyToId?: string | null;
  replyTo?: unknown;
  reactions?: unknown;
  attachments?: unknown;
}

/** A bot author from an API or realtime payload; anything malformed is not a bot. */
function asMessageBot(value: unknown): MessageBot | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  return {
    id: typeof raw.id === 'string' ? raw.id : null,
    name: typeof raw.name === 'string' ? raw.name : '',
    type: typeof raw.type === 'string' ? raw.type : 'custom',
    ...(raw.defaultName === true ? { defaultName: true } : {}),
  };
}

/**
 * Who wrote a message: a bot (with its interaction header, if it answered a
 * command), a webhook, an app (a game plugin), a member, or nobody any more.
 */
function describeAuthor(
  message: ApiMessage,
  names: ReadonlyMap<string, string>,
  t: Translator,
  unknownMember: string
): Pick<ChatMessage, 'author' | 'bot' | 'interaction' | 'webhook' | 'app'> {
  const none = { bot: null, interaction: null, webhook: null, app: null };
  const bot = message.userId ? null : asMessageBot(message.bot);
  if (bot) {
    return {
      ...none,
      author: botDisplayName(bot, t, t('lobbyMain.chat.unknownBot')),
      bot,
      interaction: readMessageInteraction({ userId: message.userId, botId: message.botId ?? bot.id, metadata: message.metadata }),
    };
  }
  const webhook = readMessageWebhook(message);
  if (webhook) return { ...none, author: webhook.displayName || t('interactions.webhook.unnamed'), webhook };
  const app = readMessageApp(message);
  // The plugin's own translation of its name when this browser knows it.
  if (app) return { ...none, author: pluginName(app.pluginId, t.locale, app.name), app };
  return { ...none, author: message.userId ? (names.get(message.userId) ?? unknownMember) : t('lobbyMain.chat.deletedUser') };
}

/**
 * A blocked author's message as the viewer sees it — the same placeholder
 * the server render (`buildMessages` in page.tsx) and the REST list give:
 * no author, no words, no poll, no reply, reactions or images
 * (security-review AUTHZ-009).
 */
export function blockedChatMessage(id: string, createdAt: string, t: Translator): ChatMessage {
  return {
    id,
    authorId: null,
    author: t('lobbyMain.chat.blockedUser'),
    timestamp: formatMessageTimestamp(createdAt, t),
    createdAt,
    body: t('lobbyMain.chat.blockedBody'),
    blocked: true,
    bot: null,
    interaction: null,
    webhook: null,
    app: null,
    poll: null,
  };
}

/** The parts of a message that can change after it was posted. */
export function mutableParts(message: ApiMessage, t: Translator): Partial<ChatMessage> {
  return {
    // A built-in bot's default text in this viewer's language.
    body: localizeBotMessage({ ...message, metadata: message.metadata ?? undefined }, t),
    mentions: readMessageMentions(message.metadata),
    pinned: typeof message.metadata?.$pinnedAt === 'string',
    ...(message.editedAt !== undefined ? { editedAt: message.editedAt } : {}),
    ...(message.replyTo !== undefined ? { replyTo: asReplyPreview(message.replyTo) } : {}),
    ...(message.replyToId !== undefined ? { replyToId: message.replyToId } : {}),
    ...(message.reactions !== undefined ? { reactions: asReactions(message.reactions) } : {}),
    ...(message.attachments !== undefined ? { attachments: asAttachments(message.attachments) } : {}),
  };
}

export function toChatMessage(
  message: ApiMessage,
  {
    names,
    t,
    unknownMember = t('lobbyMain.chat.unknownUser'),
  }: { names: ReadonlyMap<string, string>; t: Translator; unknownMember?: string }
): ChatMessage {
  if (message.blocked) return blockedChatMessage(message.id, message.createdAt, t);
  return {
    id: message.id,
    authorId: message.userId,
    ...describeAuthor(message, names, t, unknownMember),
    timestamp: formatMessageTimestamp(message.createdAt, t),
    createdAt: message.createdAt,
    body: message.content,
    poll: asChatPollView(message.poll),
    ...mutableParts(message, t),
  };
}
