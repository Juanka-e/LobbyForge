// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { authorKeyOf, isSameUtcDay, startsGroup, type GroupableMessage } from '../grouping';
import { asAttachments, asReactionUpdate, asReactions, asReplyPreview } from '../payload';
import { sameCounts, toggledReactions, withPublicCounts } from '../reactions';
import { isEmojiOnly, quickReactions, recentEmoji, rememberEmoji } from '../emoji';
import { EMOJI_CATEGORIES, emojiName, searchEmoji } from '../emoji-data';
import { checkFile, canRetry, uploadErrorOf } from '../uploads';
import { renderHook } from '@testing-library/react';
import { setReplyTarget, useReplyTarget } from '../composer-link';
import { __resetDraftsForTests, claimDrafts, draftOwner, readDraft, returnMessage, saveDraft } from '../drafts';
import { normalizeReactionEmoji } from '@/lib/reaction-emoji';

const at = (minute: number, extra: Partial<GroupableMessage> = {}): GroupableMessage => ({
  authorKey: 'user:a',
  createdAt: new Date(Date.UTC(2026, 9, 10, 10, minute)).toISOString(),
  ...extra,
});

describe('grouping', () => {
  it('joins the same author within seven minutes', () => {
    expect(startsGroup(null, at(0))).toBe(true);
    expect(startsGroup(at(0), at(6))).toBe(false);
    expect(startsGroup(at(0), at(7))).toBe(true);
    // Measured from the message before, not from the first of the block.
    expect(startsGroup(at(6), at(12))).toBe(false);
  });

  it('starts over for another author, a reply, a mention of me, a command answer and a new day', () => {
    expect(startsGroup(at(0), at(1, { authorKey: 'user:b' }))).toBe(true);
    expect(startsGroup(at(0), at(1, { isReply: true }))).toBe(true);
    expect(startsGroup(at(0), at(1, { mentionsMe: true }))).toBe(true);
    expect(startsGroup(at(0), at(1, { hasInteraction: true }))).toBe(true);
    expect(startsGroup(at(0), at(1), () => false)).toBe(true);
    expect(startsGroup(at(0), { ...at(1), createdAt: 'nonsense' })).toBe(true);
  });

  it('tells two bots, two webhook names and blocked authors apart', () => {
    const base = { authorId: null, author: 'X' };
    expect(authorKeyOf({ ...base, bot: { id: '1', name: 'A' } })).not.toBe(authorKeyOf({ ...base, bot: { id: '2', name: 'A' } }));
    expect(authorKeyOf({ ...base, webhook: { id: 'w' } })).not.toBe(authorKeyOf({ ...base, author: 'Y', webhook: { id: 'w' } }));
    expect(authorKeyOf({ ...base, blocked: true })).toBe('blocked');
    expect(isSameUtcDay('2026-10-10T23:59:00Z', '2026-10-11T00:01:00Z')).toBe(false);
  });
});

describe('payload readers', () => {
  it('reads what is right and drops what is not', () => {
    expect(asReactions([{ emoji: '👍', count: 2, me: true }, { emoji: '👍', count: 9 }, { emoji: '', count: 1 }, { emoji: 'x'.repeat(99), count: 1 }, null, { emoji: '🎉', count: 0 }])).toEqual([
      { emoji: '👍', count: 2, me: true },
    ]);
    expect(asReactions('nope')).toEqual([]);
    expect(asReplyPreview({ id: 'm', userId: 5, content: null, deleted: true })).toEqual({ id: 'm', userId: null, authorName: null, content: '', deleted: true });
    expect(asReplyPreview({})).toBeNull();
    expect(asReactionUpdate({ message: { id: 'm' }, reactions: [{ emoji: '👍', count: 1 }], actorId: 'u' })?.messageId).toBe('m');
    expect(asReactionUpdate({ reactions: [] })).toBeNull();
  });

  it('only takes images from this origin', () => {
    const image = (url: string) => ({ id: 'a', url, width: 10, height: 20 });
    expect(asAttachments([image('/api/x')])).toHaveLength(1);
    for (const url of ['https://evil.example/x.png', '//evil.example/x.png', '/\\evil.example', 'javascript:alert(1)', 'data:image/png;base64,AA']) {
      expect(asAttachments([image(url)])).toEqual([]);
    }
    expect(asAttachments([{ id: 'a', url: '/x', width: 10 }])[0]).toMatchObject({ width: null, height: null });
  });
});

describe('reactions', () => {
  it('adds, joins, leaves and removes', () => {
    const one = toggledReactions([], '👍', true);
    expect(one).toEqual([{ emoji: '👍', count: 1, me: true }]);
    expect(toggledReactions(one, '👍', true)).toEqual(one);
    expect(toggledReactions(one, '👍', false)).toEqual([]);
    expect(toggledReactions([{ emoji: '👍', count: 3, me: false }], '👍', true)).toEqual([{ emoji: '👍', count: 4, me: true }]);
  });

  it('keeps my own state over public counts', () => {
    const mine = [{ emoji: '👍', count: 1, me: true }];
    const next = withPublicCounts(mine, [{ emoji: '👍', count: 2 }, { emoji: '🎉', count: 1 }]);
    expect(next).toEqual([{ emoji: '👍', count: 2, me: true }, { emoji: '🎉', count: 1, me: false }]);
    expect(sameCounts(mine, next)).toBe(false);
  });
});

describe('emoji', () => {
  beforeEach(() => window.localStorage.clear());

  it('knows a message of only emoji', () => {
    for (const text of ['👍', '❤️', '👩‍💻 🏳️‍🌈', '🇹🇷', '1️⃣', '🎉'.repeat(10)]) expect(isEmojiOnly(text), text).toBe(true);
    for (const text of ['', '  ', 'ok 👍', '🎉'.repeat(11), '5', '©', '#1']) expect(isEmojiOnly(text), text).toBe(false);
  });

  it('lists around 400 emoji once each, all of which the API takes as a reaction', () => {
    const all = EMOJI_CATEGORIES.flatMap((category) => category.emoji.map((entry) => entry.emoji));
    expect(all.length).toBeGreaterThanOrEqual(380);
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter((emoji) => normalizeReactionEmoji(emoji) !== emoji)).toEqual([]);
  });

  it('is found in English and in Turkish, with or without the dots', () => {
    expect(searchEmoji('heart').some((entry) => entry.emoji === '❤️')).toBe(true);
    expect(searchEmoji('kalp').some((entry) => entry.emoji === '❤️')).toBe(true);
    expect(searchEmoji('ates')).toEqual(searchEmoji('ateş'));
    expect(searchEmoji('ates').length).toBeGreaterThan(0);
    expect(searchEmoji('qqqqq')).toEqual([]);
    expect(emojiName('❤️', 'tr')).not.toBe(emojiName('❤️', 'en'));
  });

  it('remembers the latest first and survives a broken store', () => {
    expect(quickReactions()).toHaveLength(3);
    rememberEmoji('🎉');
    rememberEmoji('🔥');
    rememberEmoji('🎉');
    expect(recentEmoji()).toEqual(['🎉', '🔥']);
    expect(quickReactions()[0]).toBe('🎉');
    window.localStorage.setItem('lf-recent-emoji', '{nope');
    expect(recentEmoji()).toEqual([]);
  });
});

describe('uploads', () => {
  it('checks a file before it is sent', () => {
    expect(checkFile({ type: 'image/png', size: 10 })).toBeNull();
    expect(checkFile({ type: 'image/svg+xml', size: 10 })).toBe('type');
    expect(checkFile({ type: 'image/png', size: 0 })).toBe('empty');
    expect(checkFile({ type: 'image/png', size: 9 * 1024 * 1024 })).toBe('size');
  });

  it('names a refusal', () => {
    expect(uploadErrorOf(413, 'body_too_large')).toBe('size');
    expect(uploadErrorOf(400, 'image_dimensions')).toBe('dimensions');
    expect(uploadErrorOf(400, 'invalid_image')).toBe('type');
    expect(uploadErrorOf(403, 'timed_out')).toBe('timedOut');
    expect(uploadErrorOf(403, 'email_unverified')).toBe('email');
    expect(uploadErrorOf(429, 'rate_limited')).toBe('rate');
    expect(uploadErrorOf(429, 'upload_budget_exceeded')).toBe('daily');
    expect(uploadErrorOf(413, 'image_quota_exceeded')).toBe('quota');
    expect(uploadErrorOf(500, undefined)).toBe('failed');
    expect(canRetry('network')).toBe(true);
    expect(canRetry('type')).toBe(false);
  });
});

describe('drafts', () => {
  it('belong to one account', () => {
    __resetDraftsForTests();
    claimDrafts('u1');
    saveDraft('c', { text: 'secret', mentions: [], uploads: [] });
    claimDrafts('u1');
    expect(readDraft('c')?.text).toBe('secret');
    claimDrafts('u2');
    expect(readDraft('c')).toBeNull();
  });

  it('a picked reply and a message still on its way do not pass to the next account', () => {
    __resetDraftsForTests();
    claimDrafts('u1');
    setReplyTarget('c', { id: 'm1', author: 'Ada' });
    const sender = draftOwner();
    const back = { text: 'mine', mentions: [], uploads: [], reply: null, reason: null };
    returnMessage('c', back, sender);
    expect(readDraft('c')?.text).toBe('mine');
    claimDrafts('u2');
    expect(renderHook(() => useReplyTarget('c')).result.current).toBeNull();
    returnMessage('c', back, sender);
    expect(readDraft('c')).toBeNull();
  });
});
