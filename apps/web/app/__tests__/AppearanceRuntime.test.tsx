// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { themeClassFor } from '@/lib/theme-cookie';
import AppearanceRuntime from '../AppearanceRuntime';

const root = document.documentElement;
const fetchMock = vi.fn(async () => new Response(JSON.stringify({ settings: { theme: 'dim' } }), { status: 200 }));

beforeEach(() => {
  root.className = '';
  window.localStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AppearanceRuntime', () => {
  it('applies this browser’s choices on every page, signed out too, without asking for an account', () => {
    window.localStorage.setItem('lf-accessibility', JSON.stringify({ largeText: true, highContrast: 'on' }));
    window.localStorage.setItem('lf-appearance', JSON.stringify({ density: 'compact' }));
    window.localStorage.setItem('lf-theme', 'light');
    render(<AppearanceRuntime signedIn={false} />);
    for (const name of ['force-large-text', 'force-high-contrast', 'lf-density-compact', 'lf-theme-light']) {
      expect(root.classList.contains(name), name).toBe(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('puts its classes back when the server rewrites <html class>', () => {
    window.localStorage.setItem('lf-appearance', JSON.stringify({ density: 'compact' }));
    const { rerender } = render(<AppearanceRuntime signedIn={false} serverTheme="dark" />);
    root.className = 'lf-theme-light';
    rerender(<AppearanceRuntime signedIn={false} serverTheme="lf-theme-light" />);
    expect(root.classList.contains('lf-density-compact')).toBe(true);
  });

  it('takes the account’s theme once signed in, and remembers it for the next page', async () => {
    const { rerender } = render(<AppearanceRuntime signedIn={false} />);
    rerender(<AppearanceRuntime signedIn />);
    await waitFor(() => expect(root.classList.contains('lf-theme-dim')).toBe(true));
    expect(window.localStorage.getItem('lf-theme')).toBe('dim');
    // For the server: the next page is dim from its first byte.
    expect(document.cookie).toContain('lf_theme=dim');
    expect(themeClassFor('dim')).toBe('dark lf-theme-dim');
    expect(themeClassFor('"><script>')).toBe('dark');
  });
});
