// @vitest-environment happy-dom
/** The sidebar and centre-column pieces of the redesign: unread channels, folding, the live strip, Ctrl+K and search. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/lib/i18n/client';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import { LobbyVoiceContext, type LobbyVoiceContextValue } from '../LobbyVoiceProvider';
import { makeVoice } from './voice-context';

const { subscribers, push, openProfile } = vi.hoisted(() => ({
  subscribers: new Map<string, (data: unknown) => void>(),
  push: vi.fn(),
  openProfile: vi.fn(),
}));
vi.mock('@/lib/realtime-client', () => ({
  getRealtimeClient: () => ({
    subscribe: (topic: string, handler: (data: unknown) => void) => {
      subscribers.set(topic, handler);
      return () => subscribers.delete(topic);
    },
    onReconnect: () => () => {},
  }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('../ProfileCardProvider', () => ({
  useProfileCard: () => ({ currentUserId: 'me', seedFor: () => null, openProfile }),
}));
vi.mock('../LiveMembersProvider', () => ({
  useLiveMembers: () => ({ members: [{ id: 'mira', name: 'Mira', username: 'mira.a', avatarUrl: null }], versions: new Map() }),
}));

import { setChannelMuted } from '../channel-mute';
import { LobbyLiveStrip } from '../LobbyLiveStrip';
import { LobbyTextChannels } from '../LobbyTextChannels';
import { QuickSwitcher } from '../QuickSwitcher';
import { SearchPanel } from '../SearchPanel';

const TEXT = [
  { id: 'general', name: 'general', category: 'text' as const, kind: 'text' as const },
  { id: 'news', name: 'news', category: 'text' as const, kind: 'announcement' as const },
  { id: 'design', name: 'design', category: 'text' as const, kind: 'text' as const },
];
const ROOMS = [
  { id: 'lounge', name: 'Main Lounge' },
  { id: 'focus', name: 'Focus' },
];

let answers: Record<string, unknown>;
const requests: string[] = [];

function wrap(ui: ReactNode, voice: LobbyVoiceContextValue = makeVoice({ activeTextChannelId: 'general' })) {
  return render(
    <I18nProvider {...providerPropsFor('en')}>
      <LobbyVoiceContext.Provider value={voice}>{ui}</LobbyVoiceContext.Provider>
    </I18nProvider>
  );
}

beforeEach(() => {
  answers = {};
  requests.length = 0;
  subscribers.clear();
  push.mockReset();
  openProfile.mockReset();
  window.localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    requests.push(input);
    const key = Object.keys(answers).find((part) => input.includes(part));
    return key ? Response.json(answers[key]) : Response.json({}, { status: 404 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('unread channels', () => {
  const row = (name: string) => screen.getByRole('button', { name: new RegExp(name) });

  it('marks what the server says is unread, never the open channel', async () => {
    answers['/unread'] = { channels: [{ channelId: 'news', unread: true, mentions: 0 }, { channelId: 'general', unread: true, mentions: 3 }, { channelId: 'design', unread: true, mentions: 2 }] };
    wrap(<LobbyTextChannels channels={TEXT} />);
    await waitFor(() => expect(row('news')).toHaveAttribute('data-unread', 'true'));
    expect(row('general')).not.toHaveAttribute('data-unread');
    expect(screen.getByTestId('channel-mention-badge')).toHaveTextContent('2');
  });

  it('counts again when another channel opens: the one left may hold missed messages', async () => {
    answers['/unread'] = { channels: [{ channelId: 'general', unread: 2, mentions: 0 }] };
    const at = (id: string) => (
      <I18nProvider {...providerPropsFor('en')}>
        <LobbyVoiceContext.Provider value={makeVoice({ activeTextChannelId: id })}>
          <LobbyTextChannels channels={TEXT} />
        </LobbyVoiceContext.Provider>
      </I18nProvider>
    );
    const view = render(at('general'));
    await waitFor(() => expect(requests.filter((url) => url.includes('/unread'))).toHaveLength(1));
    expect(row('general')).not.toHaveAttribute('data-unread');
    view.rerender(at('news'));
    await waitFor(() => expect(row('general')).toHaveAttribute('data-unread', 'true'), { timeout: 3_000 });
  });

  it('a muted channel stays quiet, but a mention still shows', async () => {
    setChannelMuted('news', true);
    setChannelMuted('design', true);
    answers['/unread'] = { channels: [{ channelId: 'news', unread: true, mentions: 0 }, { channelId: 'design', unread: true, mentions: 1 }] };
    wrap(<LobbyTextChannels channels={TEXT} />);
    await waitFor(() => expect(row('design')).toHaveAttribute('data-unread', 'true'));
    expect(row('news')).not.toHaveAttribute('data-unread');
    expect(screen.getAllByRole('img', { name: 'Notifications muted' })).toHaveLength(2);
  });

  it('folded, the group keeps the open and the unread channel, and remembers it', async () => {
    answers['/unread'] = { channels: [{ channelId: 'news', unread: true, mentions: 0 }] };
    const first = wrap(<LobbyTextChannels channels={TEXT} />);
    await waitFor(() => expect(row('news')).toHaveAttribute('data-unread', 'true'));
    const heading = screen.getByRole('button', { name: 'Text Channels' });
    fireEvent.click(heading);
    expect(heading).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('design')).toBeNull();
    expect(screen.getByText('general')).toBeTruthy();
    expect(screen.getByText('news')).toBeTruthy();
    first.unmount();
    wrap(<LobbyTextChannels channels={TEXT} />);
    expect(screen.getByRole('button', { name: 'Text Channels' })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('the live strip', () => {
  const strip = (voice?: LobbyVoiceContextValue) =>
    wrap(<LobbyLiveStrip serverId="srv-1" rooms={ROOMS} initialOccupants={{}} apps={[{ id: 'quiz', name: 'Quiz' }]} knownNames={{}} />, voice);

  it('is not there while every room is empty', async () => {
    answers['/api/presence'] = { presences: [] };
    answers['/activities'] = { activities: [] };
    strip();
    await waitFor(() => expect(requests.some((url) => url.includes('/activities'))).toBe(true));
    await act(async () => {});
    expect(screen.queryByTestId('live-strip')).toBeNull();
  });

  it('shows who is in a room and what they play, and joins on one click', async () => {
    answers['/api/presence'] = { presences: [{ userId: 'mira', channelId: 'focus' }, { userId: 'x', channelId: 'not-a-room' }] };
    answers['/activities'] = { activities: [{ channelId: 'focus', pluginId: 'quiz' }] };
    const voice = makeVoice();
    strip(voice);
    expect(await screen.findByText('Playing Quiz')).toBeTruthy();
    expect(screen.getByTestId('live-strip').querySelectorAll('[data-live-room]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Join Focus' }));
    expect(voice.connectToChannel).toHaveBeenCalledWith('focus');
    fireEvent.click(screen.getByRole('button', { name: 'Open activity' }));
    expect(voice.openActivities).toHaveBeenCalledWith({ channelId: 'focus', channelName: 'Focus' });
  });

  it('does not repeat the room the viewer is in', async () => {
    answers['/api/presence'] = { presences: [{ userId: 'mira', channelId: 'focus' }] };
    strip(makeVoice({ activeChannelId: 'focus' }));
    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    await act(async () => {});
    expect(screen.queryByTestId('live-strip')).toBeNull();
  });
});

describe('the quick switcher', () => {
  const MENU = [{ href: '/admin/settings/roles', icon: 'shield', labelKey: 'lobby.server.roles' }];
  const open = (voice = makeVoice()) => {
    wrap(<QuickSwitcher textChannels={TEXT} voiceChannels={ROOMS} adminMenu={MENU} />, voice);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    return { voice, field: screen.getByRole('combobox', { name: 'Jump to' }) };
  };

  it('Ctrl+K, a few letters and Enter open a channel', () => {
    const { voice, field } = open();
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'des' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(voice.setActiveTextChannel).toHaveBeenCalledWith('design', 'design');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the arrows move the selection and wrap around', () => {
    const { voice, field } = open();
    fireEvent.change(field, { target: { value: 'o' } });
    const before = screen.getAllByRole('option').length;
    expect(before).toBeGreaterThan(1);
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    const options = screen.getAllByRole('option');
    expect(options[options.length - 1]).toHaveAttribute('aria-selected', 'true');
    expect(field.getAttribute('aria-activedescendant')).toBe(options[options.length - 1]!.id);
    expect(voice.setActiveTextChannel).not.toHaveBeenCalled();
  });

  it('joins a room, opens a person by username, and goes to a settings page', () => {
    const { voice, field } = open();
    fireEvent.change(field, { target: { value: 'focus' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(voice.connectToChannel).toHaveBeenCalledWith('focus');
    for (const [query, check] of [
      ['@mira.a', () => expect(openProfile).toHaveBeenCalledWith({ userId: 'mira' })],
      ['roles', () => expect(push).toHaveBeenCalledWith('/admin/settings/roles')],
    ] as const) {
      fireEvent.keyDown(window, { key: 'k', metaKey: true });
      const next = screen.getByRole('combobox');
      fireEvent.change(next, { target: { value: query } });
      fireEvent.keyDown(next, { key: 'Enter' });
      check();
    }
  });

  it('says so when nothing matches, and Escape closes it', () => {
    const { field } = open();
    fireEvent.change(field, { target: { value: 'zzz' } });
    expect(screen.getByText('Nothing called “zzz” here')).toBeTruthy();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the search panel', () => {
  const HIT = { id: 'm1', channelId: 'design', channelName: 'design', userId: 'mira', authorName: 'Mira', content: 'the new Logo is in', createdAt: '2026-12-31T10:00:00.000Z' };
  const panel = (mode: 'search' | 'pinned', onJump = vi.fn()) => {
    wrap(<SearchPanel serverId="srv-1" mode={mode} channelId="general" channelName="general" avatarFor={() => null} onJump={onJump} onClose={vi.fn()} />);
    return onJump;
  };

  it('asks the server, not the loaded messages, and jumps to a result', async () => {
    answers['/messages/search'] = { messages: [HIT], hasMore: false };
    const onJump = panel('search');
    const field = screen.getByRole('searchbox', { name: 'Search messages' });
    fireEvent.change(field, { target: { value: 'l' } });
    expect(screen.getByText('Type at least two characters')).toBeTruthy();
    fireEvent.change(field, { target: { value: 'logo' } });
    expect((await screen.findByText('Logo')).tagName).toBe('MARK');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain('q=logo');
    expect(requests[0]).not.toContain('channelId');
    fireEvent.click(screen.getByText('Mira'));
    expect(onJump).toHaveBeenCalledWith(HIT);
  });

  it('"only here" narrows to the open channel; more pages continue from the last result', async () => {
    answers['/messages/search'] = { messages: [HIT], hasMore: true };
    panel('search');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'logo' } });
    await screen.findByText('Mira');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Only in #general' }));
    await waitFor(() => expect(requests.at(-1)).toContain('channelId=general'));
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(requests.at(-1)).toContain(`before=${encodeURIComponent(HIT.createdAt)}`));
  });

  it('lists the channel’s pins at once, and says when there are none or it failed', async () => {
    answers['/messages/search'] = { messages: [], hasMore: false };
    panel('pinned');
    expect(await screen.findByText('No pinned messages in this channel yet')).toBeTruthy();
    expect(requests[0]).toMatch(/pinned=1.*channelId=general/);
    cleanup();
    answers = {};
    panel('pinned');
    expect(await screen.findByText('Couldn’t load messages. Try again in a moment.')).toBeTruthy();
  });
});
