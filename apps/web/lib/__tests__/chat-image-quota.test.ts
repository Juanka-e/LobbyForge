/** LOBBYFORGE_CHAT_IMAGE_QUOTA_MB: what a member may keep in chat images. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const used = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db', () => ({ getDb: () => ({}) }));
vi.mock('@lobbyforge/db', () => ({
  getUserById: vi.fn(),
  getUserStoredImageBytes: vi.fn(() => {
    throw new Error('avatars and banners do not count here');
  }),
  getUserChatImageBytes: used,
  USER_IMAGE_QUOTA_BYTES: 1,
}));

import { chatImageQuotaBytes, checkChatImageQuota } from '../upload-quota';

const MIB = 1024 * 1024;
afterEach(() => vi.unstubAllEnvs());

describe('chat image quota', () => {
  it.each([
    [undefined, 100],
    ['', 100],
    ['250', 250],
    [' 5 ', 5],
    ['0', 100],
    ['-3', 100],
    ['1.5', 100],
    ['lots', 100],
  ])('%j gives %i MiB', (value, megabytes) => {
    vi.stubEnv('LOBBYFORGE_CHAT_IMAGE_QUOTA_MB', value);
    expect(chatImageQuotaBytes()).toBe(megabytes * MIB);
  });

  it('allows an image that just fits and refuses one byte more', async () => {
    vi.stubEnv('LOBBYFORGE_CHAT_IMAGE_QUOTA_MB', '1');
    used.mockResolvedValue(MIB - 10);
    expect(await checkChatImageQuota('u', 10)).toEqual({ ok: true, usedBytes: MIB - 10, quotaBytes: MIB });
    expect((await checkChatImageQuota('u', 11)).ok).toBe(false);
  });
});
