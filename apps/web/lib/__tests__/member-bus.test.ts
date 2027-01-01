import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { publish, incr, get, set, pttl, calls, listServerIdsForUser } = vi.hoisted(() => {
  const calls: string[] = [];
  return {
    calls,
    publish: vi.fn(async (channel: string, _payload: string) => {
      calls.push(`publish ${channel}`);
      return 1;
    }),
    incr: vi.fn(async (key: string) => {
      calls.push(`incr ${key}`);
      return 1;
    }),
    get: vi.fn(async (_key: string): Promise<string | null> => null),
    set: vi.fn(async (..._args: unknown[]): Promise<string | null> => 'OK'),
    pttl: vi.fn(async (_key: string) => 0),
    listServerIdsForUser: vi.fn(),
  };
});
vi.mock('@/lib/redis', () => ({ redis: { publish, incr, get, set, pttl } }));
vi.mock('@/lib/db', () => ({ getDb: () => ({ __db: true }) }));
vi.mock('@lobbyforge/db', () => ({ listServerIdsForUser }));

import {
  lobbyVersionKey,
  MEMBER_EVENT_MAX_IDS,
  memberTopicName,
  publishAppsChanged,
  publishChannelsChanged,
  publishMembersChanged,
  publishMembersRemoved,
  publishProfileChanged,
  publishRolesChanged,
  publishUnreadChanged,
  readLobbyVersion,
  UNREAD_SIGNAL_INTERVAL_MS,
} from '@/lib/member-bus';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

beforeEach(() => {
  publish.mockClear();
  incr.mockClear();
  get.mockReset().mockResolvedValue(null);
  calls.length = 0;
  listServerIdsForUser.mockReset();
});

function sent(): Array<[string, unknown]> {
  return publish.mock.calls.map(([channel, payload]) => [channel, JSON.parse(payload)]);
}

describe('member bus (docs/PROFILES.md "Live updates")', () => {
  it('names who changed, never what — one topic per server', async () => {
    publishMembersChanged('s1', [id(1), id(1), id(2)]);
    publishMembersRemoved('s1', [id(3)]);
    publishRolesChanged('s1');
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(3));
    expect(sent()).toEqual([
      [memberTopicName('s1'), { type: 'members-changed', userIds: [id(1), id(2)] }],
      [memberTopicName('s1'), { type: 'members-removed', userIds: [id(3)] }],
      [memberTopicName('s1'), { type: 'roles-changed' }],
    ]);
    expect(memberTopicName('s1')).toMatch(/^lf:[^:]+:members:s1$/);
  });

  it('a channel or app change is a bare signal on the same topic', async () => {
    publishChannelsChanged('s1');
    publishAppsChanged('s1');
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    expect(sent()).toEqual([
      [memberTopicName('s1'), { type: 'channels-changed' }],
      [memberTopicName('s1'), { type: 'apps-changed' }],
    ]);
  });

  it('a structure signal bumps the lobby counter first, then publishes; member signals do not bump it', async () => {
    publishMembersChanged('s1', [id(1)]);
    publishChannelsChanged('s1');
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    expect(calls).toEqual([
      `publish ${memberTopicName('s1')}`,
      `incr ${lobbyVersionKey('s1')}`,
      `publish ${memberTopicName('s1')}`,
    ]);
    expect(lobbyVersionKey('s1')).toMatch(/^lf:[^:]+:lobby-version:s1$/);
  });

  it('publishes even when the counter cannot be bumped', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    incr.mockRejectedValueOnce(new Error('redis down'));
    publishAppsChanged('s1');
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('reads the counter: 0 before any change, null when Redis cannot say', async () => {
    expect(await readLobbyVersion('s1')).toBe(0);
    get.mockResolvedValueOnce('7');
    expect(await readLobbyVersion('s1')).toBe(7);
    get.mockResolvedValueOnce('junk');
    expect(await readLobbyVersion('s1')).toBeNull();
    get.mockRejectedValueOnce(new Error('redis down'));
    expect(await readLobbyVersion('s1')).toBeNull();
    expect(get).toHaveBeenCalledWith(lobbyVersionKey('s1'));
  });

  it('a big id list goes out in chunks the gateway accepts', () => {
    publishMembersChanged('s1', Array.from({ length: MEMBER_EVENT_MAX_IDS + 1 }, (_, i) => id(i)));
    const lengths = sent().map(([, event]) => (event as { userIds: string[] }).userIds.length);
    expect(lengths).toEqual([MEMBER_EVENT_MAX_IDS, 1]);
  });

  it('a profile change reaches every community of the account', async () => {
    listServerIdsForUser.mockResolvedValue(['s1', 's2']);
    publishProfileChanged(id(7));
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    expect(sent().map(([channel]) => channel)).toEqual([memberTopicName('s1'), memberTopicName('s2')]);
  });

  it('never throws into the caller: a failed lookup or publish is only logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    listServerIdsForUser.mockRejectedValue(new Error('db down'));
    expect(() => publishProfileChanged(id(7))).not.toThrow();
    publish.mockRejectedValueOnce(new Error('redis down'));
    expect(() => publishRolesChanged('s1')).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
    warn.mockRestore();
  });
});

describe('unread-changed (docs/MESSAGES.md "Unread")', () => {
  /** A Redis whose clock is the fake timers' — SET … PX … NX and PTTL. */
  let keys: Map<string, number>;
  const pass = async (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const signals = () => sent().filter(([, event]) => (event as { type: string }).type === 'unread-changed');

  beforeEach(() => {
    vi.useFakeTimers();
    keys = new Map();
    set.mockReset().mockImplementation(async (...args: unknown[]) => {
      const key = args[0] as string;
      if ((keys.get(key) ?? 0) > Date.now()) return null;
      keys.set(key, Date.now() + (args[3] as number));
      return 'OK';
    });
    pttl.mockReset().mockImplementation(async (key: string) => (keys.get(key) ?? 0) - Date.now());
  });
  afterEach(async () => {
    await pass(UNREAD_SIGNAL_INTERVAL_MS * 2);
    vi.useRealTimers();
  });

  it('names no channel, and goes to everyone in the community', async () => {
    publishUnreadChanged('u1');
    await pass(0);
    expect(signals()).toEqual([[memberTopicName('u1'), { type: 'unread-changed' }]]);
  });

  it('a burst is one signal at once and one at the end of the interval; quiet channels send nothing more', async () => {
    for (let i = 0; i < 20; i += 1) {
      publishUnreadChanged('u2');
      await pass(50);
    }
    expect(signals()).toHaveLength(1);
    await pass(UNREAD_SIGNAL_INTERVAL_MS);
    expect(signals()).toHaveLength(2);
    await pass(UNREAD_SIGNAL_INTERVAL_MS * 5);
    expect(signals()).toHaveLength(2);
  });

  it('never more than one per interval, however long it goes on', async () => {
    const seconds = 30;
    for (let i = 0; i < seconds * 10; i += 1) {
      publishUnreadChanged('u3');
      await pass(100);
    }
    expect(signals().length).toBeLessThanOrEqual(1 + (seconds * 1000) / UNREAD_SIGNAL_INTERVAL_MS);
    expect(signals().length).toBeGreaterThan(5);
  });

  it('servers do not hold each other back, and Redis being down is survived', async () => {
    publishUnreadChanged('u4');
    publishUnreadChanged('u5');
    await pass(0);
    expect(signals()).toHaveLength(2);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    set.mockRejectedValue(new Error('down'));
    publishUnreadChanged('u6');
    await pass(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
