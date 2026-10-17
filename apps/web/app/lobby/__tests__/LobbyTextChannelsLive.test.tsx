// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/client';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import { LobbyVoiceContext, type LobbyVoiceContextValue } from '../LobbyVoiceProvider';
import { makeVoice } from './voice-context';

/**
 * docs/REALTIME.md "Lobby structure": the channel list re-renders live
 * (LobbyStructureSync). The open channel renamed shows its new name; the
 * open channel deleted (or hidden from this viewer) moves the chat to the
 * first channel left — only while the chat is what the centre shows.
 */

vi.mock('@/lib/realtime-client', () => ({
  getRealtimeClient: () => ({ subscribe: () => () => {}, onReconnect: () => () => {} }),
}));
vi.mock('../ProfileCardProvider', () => ({ useProfileCard: () => ({ currentUserId: 'me', seedFor: () => null }) }));

import { LobbyTextChannels } from '../LobbyTextChannels';

type Channel = { id: string; name: string; category: 'text' };
const GENERAL: Channel = { id: 'general', name: 'general', category: 'text' };
const RANDOM: Channel = { id: 'random', name: 'random', category: 'text' };

function renderList(voice: LobbyVoiceContextValue, channels: Channel[]) {
  const tree = (list: Channel[]) => (
    <I18nProvider {...providerPropsFor('en')}>
      <LobbyVoiceContext.Provider value={voice}>
        <LobbyTextChannels channels={list} />
      </LobbyVoiceContext.Provider>
    </I18nProvider>
  );
  const view = render(tree(channels));
  return { rerender: (list: Channel[]) => view.rerender(tree(list)) };
}

describe('the open channel follows live channel changes', () => {
  it('nothing happens while the open channel is still there under its name', () => {
    const voice = makeVoice({ activeTextChannelId: 'random', activeTextChannelName: 'random' });
    const view = renderList(voice, [GENERAL, RANDOM]);
    view.rerender([GENERAL, RANDOM, { id: 'new', name: 'new', category: 'text' }]);
    expect(voice.setActiveTextChannel).not.toHaveBeenCalled();
  });

  it('a renamed open channel shows its new name', () => {
    const voice = makeVoice({ activeTextChannelId: 'random', activeTextChannelName: 'random' });
    const view = renderList(voice, [GENERAL, RANDOM]);
    view.rerender([GENERAL, { ...RANDOM, name: 'off-topic' }]);
    expect(voice.setActiveTextChannel).toHaveBeenCalledWith('random', 'off-topic');
  });

  it('a deleted open channel moves the chat to the first channel left', () => {
    const voice = makeVoice({ activeTextChannelId: 'random', activeTextChannelName: 'random' });
    const view = renderList(voice, [GENERAL, RANDOM]);
    view.rerender([GENERAL]);
    expect(voice.setActiveTextChannel).toHaveBeenCalledWith('general', 'general');
  });

  it('a DM or a voice room on screen stays put', () => {
    const voice = makeVoice({ mainViewMode: 'dm', activeTextChannelId: 'random', activeTextChannelName: 'random' });
    const view = renderList(voice, [GENERAL, RANDOM]);
    view.rerender([GENERAL]);
    expect(voice.setActiveTextChannel).not.toHaveBeenCalled();
  });
});
