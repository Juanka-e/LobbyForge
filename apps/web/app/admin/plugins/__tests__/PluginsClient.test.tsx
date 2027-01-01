// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import { I18nProvider } from '@/lib/i18n/client';
import PluginsClient, { type CardPackView } from '../PluginsClient';

const pack = (id: string, name: string): CardPackView => ({
  id,
  pluginId: 'hushle',
  slug: id,
  name,
  language: 'en',
  description: null,
  isBuiltIn: false,
  cardCount: 1,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('word packs', () => {
  it('shows the words of the chosen pack (they used to stay on “Loading…”), and says when they cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('packId=one')
          ? new Response(
              JSON.stringify({ cards: [{ id: 'c', word: 'Lantern', forbiddenWords: 'light', difficulty: 'easy', category: 'general', ordinal: 0 }] })
            )
          : new Response('{}', { status: 500 })
      )
    );
    render(
      <I18nProvider {...providerPropsFor('en')}>
        <PluginsClient initialPacks={[pack('one', 'First'), pack('two', 'Second')]} loadFailed={false} />
      </I18nProvider>
    );
    expect(await screen.findByText('Lantern')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Second/ }));
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^First/ }));
    expect(screen.getByText('Lantern')).toBeInTheDocument();
  });
});
