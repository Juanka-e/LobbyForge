/**
 * For `vi.mock('@lobbyforge/db', …)` in tests of routes that answer with
 * messages: what `lib/chat-message-view.ts` looks up for a page, with
 * nothing found — no reactions, no images, no replied-to messages.
 */
export const chatDbMock = {
  MAX_ATTACHMENTS_PER_MESSAGE: 4,
  MAX_REACTION_EMOJI_PER_MESSAGE: 20,
  UNPOSTED_ATTACHMENT_TTL_MS: 24 * 60 * 60 * 1000,
  INVALID_ATTACHMENT_CODE: 'invalid_attachment',
  createMessageWithAttachments: async () => {
    throw new Error('not expected in this test');
  },
  deleteExpiredUnpostedAttachments: async () => 0,
  getBlockedUserIds: async () => new Set<string>(),
  getUserLocale: async () => null,
  listAttachmentsForMessages: async () => new Map(),
  listNamesInServer: async () => new Map(),
  listReactionsForMessages: async () => new Map(),
  listReplyPreviews: async () => new Map(),
};
