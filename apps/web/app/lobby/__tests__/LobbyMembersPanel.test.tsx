// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/client';
import { providerPropsFor } from '@/lib/i18n/catalogue';

/**
 * The members panel's type and rows. `font-label-*` only names a font
 * family, so the names and headings used to fall back to the page's 16px;
 * they now carry their sizes (14px names, 12px headings). A member who is
 * around shows their custom status under the name, a guest says so, and
 * someone in voice gets the speaker glyph.
 */

vi.mock('@/lib/realtime-client', () => ({
  getRealtimeClient: () => ({ subscribe: () => () => {}, onReconnect: () => () => {} }),
}));
vi.mock('../LobbyVoiceProvider', () => ({
  useOptionalLobbyVoice: () => null,
  useLobbyVoice: () => ({ getRemoteVolume: () => 1, setRemoteVolume: () => {} }),
}));

const ADA = '00000000-0000-0000-0000-0000000000a1';
const BOB = '00000000-0000-0000-0000-0000000000b2';
const CY = '00000000-0000-0000-0000-0000000000c3';
const VOICE = 'voice-1';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/api/presence')) {
        return Response.json({
          presences: [
            { userId: ADA, channelId: 'text-1', status: 'online', lastSeen: Date.now() },
            { userId: CY, channelId: VOICE, status: 'online', lastSeen: Date.now() },
          ],
        });
      }
      return Response.json({});
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderPanel() {
  const { LobbyMembersClient } = await import('../LobbyMembersClient');
  render(
    <I18nProvider {...providerPropsFor('en')}>
      <LobbyMembersClient
        serverId="srv-1"
        initialMembers={[
          { id: ADA, name: 'Ada', status: 'online', statusText: '  Mapping the coast  ' },
          { id: BOB, name: 'Bob', status: 'offline', statusText: 'Gone fishing', isGuest: true },
          { id: CY, name: 'Cy', status: 'in-voice' },
        ]}
        voiceChannelIds={[VOICE]}
        currentUserId={ADA}
      />
    </I18nProvider>
  );
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByText('Online - 2')).toBeTruthy());
}

describe('members panel rows', () => {
  it('sizes the headings and names explicitly', async () => {
    await renderPanel();
    const heading = screen.getByText('Online - 2').closest('h3')!;
    expect(heading.className).toContain('text-[12px]');
    expect(heading.className).not.toContain('uppercase');
    const name = screen.getByText('Ada');
    expect(name.className).toContain('text-[14px]');
    expect(name.className).not.toMatch(/font-label/);
  });

  it('shows a custom status under the name while the member is around, trimmed', async () => {
    await renderPanel();
    expect(screen.getByText('Mapping the coast')).toBeTruthy();
    // Offline: no status line, but a guest still says so.
    expect(screen.queryByText('Gone fishing')).toBeNull();
    expect(screen.getByText('Guest')).toBeTruthy();
  });

  it('marks someone in voice with the speaker glyph, and nobody else', async () => {
    await renderPanel();
    await waitFor(() => expect(screen.getByText('Cy').closest('[data-member-row]')!.querySelector('[data-voice-status="volume_up"]')).toBeTruthy());
    expect(screen.getByText('Ada').closest('[data-member-row]')!.querySelector('[data-voice-status="volume_up"]')).toBeNull();
    expect(screen.getAllByRole('img', { name: 'In voice' })).toHaveLength(1);
  });
});
