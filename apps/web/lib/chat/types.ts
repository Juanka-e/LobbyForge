import type { MessageAppInfo, MessageInteractionInfo, MessageWebhookInfo } from '@/lib/bots/interaction-meta';
import type { ChatPollView } from '@/lib/chat-polls';
import type { StoredMention } from '@/lib/mentions';

/**
 * A chat message as the lobby shows it. Client-safe.
 *
 * Everything from `replyToId` down is the chat contract's newer part: a
 * payload from an older server, a bot or the local echo may lack it, so
 * every reader treats it as possibly absent (lib/chat/payload.ts).
 */
export interface ChatMessage {
  id: string;
  authorId: string | null;
  author: string;
  authorColor?: 'primary' | 'default';
  timestamp: string;
  /** Raw ISO instant — day separators and the exact-time tooltip need it. */
  createdAt: string;
  body: string;
  /** Demo data only. */
  attachment?: { name: string; size: string };
  blocked?: boolean;
  pinned?: boolean;
  /** Set when a bot wrote the message — rendered with the BOT badge. */
  bot?: MessageBot | null;
  /** A bot's answer to a slash command: "↳ <user> used /<command>". */
  interaction?: MessageInteractionInfo | null;
  /** Posted by an incoming channel webhook — rendered with the WEBHOOK badge. */
  webhook?: MessageWebhookInfo | null;
  /** Posted by a game plugin during an activity (`chat.post`) — rendered with the APP badge. */
  app?: MessageAppInfo | null;
  /** A poll message (docs/CHAT_POLLS.md): the poll as this viewer sees it. */
  poll?: ChatPollView | null;
  /** Members the message names (docs/PROFILES.md "Mentions"). */
  mentions?: StoredMention[];
  /** When the text was last edited (null / absent: never). */
  editedAt?: string | null;
  replyToId?: string | null;
  replyTo?: ReplyPreview | null;
  reactions?: MessageReaction[];
  attachments?: MessageAttachment[];
}

export interface MessageBot {
  id: string | null;
  name: string;
  type: string;
  /** The server says the name is a built-in default: show it in the viewer's language. */
  defaultName?: boolean;
}

/** What a reply shows of the message it answers. */
export interface ReplyPreview {
  id: string;
  userId: string | null;
  /** A bot, webhook or app name when there is no user. */
  authorName: string | null;
  /** The first 200 characters; '' when deleted or blocked. */
  content: string;
  deleted?: boolean;
  blocked?: boolean;
  hasAttachments?: boolean;
}

export interface MessageReaction {
  emoji: string;
  count: number;
  /** This viewer is one of them. */
  me: boolean;
}

export interface MessageAttachment {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  /** Same-origin. */
  url: string;
}
