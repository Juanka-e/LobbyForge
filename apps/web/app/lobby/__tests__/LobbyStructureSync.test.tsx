// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';

/**
 * docs/REALTIME.md "Lobby structure": a channel or app change on
 * `members:{serverId}` renders the lobby again (router.refresh), once per
 * burst; so does a role edit and a change to the viewer's own membership,
 * never someone else's profile edit. Each time the topic goes live, the
 * counter the render read is compared with GET …/lobby-version: a change
 * nobody heard about (before the subscription, or while the socket was
 * down) renders again; the same number renders nothing.
 */

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

type Handler = (data: unknown) => void;
const subs = vi.hoisted(() => ({
  handler: null as Handler | null,
  onLive: null as (() => void) | null,
  topic: '',
  unsubscribed: 0,
}));
vi.mock('@/lib/realtime-client', () => ({
  getRealtimeClient: () => ({
    subscribe: (topic: string, handler: Handler, options: { onLive?: () => void } = {}) => {
      subs.topic = topic;
      subs.handler = handler;
      subs.onLive = options.onLive ?? null;
      return () => {
        subs.unsubscribed += 1;
      };
    },
  }),
}));

import { changesLobbyStructure, LobbyStructureSync } from '../LobbyStructureSync';

const ME = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';

/** What GET …/lobby-version answers: a number, a status, or a network error. */
let answer: { version: number } | { status: number } | 'offline' = { version: 3 };
const fetchMock = vi.fn(async (_url: string) => {
  if (answer === 'offline') throw new TypeError('Failed to fetch');
  if ('status' in answer) return new Response('{}', { status: answer.status });
  return Response.json(answer);
});

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  answer = { version: 3 };
  subs.handler = null;
  subs.onLive = null;
  subs.unsubscribed = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount(version: number | null = 3) {
  return render(<LobbyStructureSync serverId="srv-1" currentUserId={ME} version={version} />);
}

function emit(data: unknown) {
  act(() => subs.handler?.(data));
}

async function goLive() {
  await act(async () => {
    subs.onLive?.();
    await vi.runAllTicks();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function settle() {
  act(() => {
    vi.advanceTimersByTime(1_100);
  });
}

describe('changesLobbyStructure', () => {
  it('channels, apps and roles change the lobby; so does the viewer’s own membership', () => {
    expect(changesLobbyStructure({ type: 'channels-changed' }, ME)).toBe(true);
    expect(changesLobbyStructure({ type: 'apps-changed' }, ME)).toBe(true);
    expect(changesLobbyStructure({ type: 'roles-changed' }, ME)).toBe(true);
    expect(changesLobbyStructure({ type: 'members-changed', userIds: [OTHER, ME] }, ME)).toBe(true);
  });

  it('someone else’s change, a removal and junk do not', () => {
    expect(changesLobbyStructure({ type: 'members-changed', userIds: [OTHER] }, ME)).toBe(false);
    expect(changesLobbyStructure({ type: 'members-changed', userIds: [ME] }, null)).toBe(false);
    expect(changesLobbyStructure({ type: 'members-removed', userIds: [OTHER] }, ME)).toBe(false);
    expect(changesLobbyStructure(null, ME)).toBe(false);
    expect(changesLobbyStructure('channels-changed', ME)).toBe(false);
    expect(changesLobbyStructure({ type: 7 }, ME)).toBe(false);
  });
});

describe('LobbyStructureSync — events', () => {
  it('listens on the community’s members topic and lets go on unmount', () => {
    const view = mount();
    expect(subs.topic).toBe('members:srv-1');
    view.unmount();
    expect(subs.unsubscribed).toBe(1);
  });

  it('a new channel renders the lobby again — a burst only once', () => {
    mount();
    emit({ type: 'channels-changed' });
    emit({ type: 'channels-changed' });
    emit({ type: 'apps-changed' });
    expect(refresh).not.toHaveBeenCalled();
    settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    emit({ type: 'apps-changed' });
    settle();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('someone else’s profile edit renders nothing', () => {
    mount();
    emit({ type: 'members-changed', userIds: [OTHER] });
    settle();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a pending render is dropped on unmount', () => {
    const view = mount();
    emit({ type: 'channels-changed' });
    view.unmount();
    settle();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('LobbyStructureSync — going live', () => {
  it('asks for the counter of this community, with the session', async () => {
    mount();
    await goLive();
    expect(fetchMock).toHaveBeenCalledWith('/api/servers/srv-1/lobby-version', { credentials: 'same-origin', cache: 'no-store' });
  });

  it('the number the page render read: nothing to do, first time or after a reconnect', async () => {
    mount(3);
    await goLive();
    await goLive();
    settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a newer number — a change made before the subscription — renders again', async () => {
    answer = { version: 4 };
    mount(3);
    await goLive();
    settle();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('the first time, an unanswered check renders nothing (the render is current enough)', async () => {
    answer = { status: 503 };
    mount(3);
    await goLive();
    answer = 'offline';
    settle();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('after a reconnect, an unanswered check renders again to be safe', async () => {
    mount(3);
    await goLive();
    answer = 'offline';
    await goLive();
    settle();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('without a number from the render: the first time nothing, a reconnect renders again', async () => {
    mount(null);
    await goLive();
    settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    await goLive();
    settle();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
