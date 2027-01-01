// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/client';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import ProfileBody from '../ProfileBody';

// happy-dom decodes no pictures: the crop dialog gets a ready one.
vi.mock('@/lib/image-crop', async (original) => ({
  ...(await original<typeof import('@/lib/image-crop')>()),
  loadImage: async () => ({ src: 'blob:picture', naturalWidth: 2000, naturalHeight: 1000 }) as HTMLImageElement,
  renderCrop: () => 'data:image/webp;base64,AAAA',
}));

type BodyProps = Parameters<typeof ProfileBody>[0];

function makeUser(overrides: Record<string, unknown> = {}): NonNullable<BodyProps['user']> {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    displayName: 'Ada',
    email: 'ada@example.com',
    isGuest: false,
    avatarUrl: null,
    bannerUrl: null,
    statusText: null,
    bio: null,
    ...overrides,
  } as unknown as NonNullable<BodyProps['user']>;
}

function renderBody(user: NonNullable<BodyProps['user']>, locale = 'en') {
  render(
    <I18nProvider {...providerPropsFor(locale)}>
      <ProfileBody user={user} communities={[]} initialServerId={null} />
    </I18nProvider>
  );
}

/** The banner upload answers `status`/`body`; anything else (the email status) answers a plain 200. */
function bannerResponds(status: number, body: unknown) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).includes('/api/users/me/banner')) return new Response(JSON.stringify(body), { status });
    return new Response(JSON.stringify({}), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Choose a file, then save it in the crop dialog that opens. */
async function pickBannerFile(save = 'Save banner') {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'banner.png', { type: 'image/png' });
  fireEvent.change(input, { target: { files: [file] } });
  const button = await screen.findByRole('button', { name: save });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// security-review FILE-001: guests cannot store images.
describe('ProfileBody — guest images', () => {
  it('a guest sees why, the avatar button is disabled and the banner upload is gone', () => {
    bannerResponds(200, {});
    renderBody(makeUser({ isGuest: true, email: null }));

    const note = screen.getByText("Guests can't add an avatar or banner. Create an account to use your own images.");
    const avatar = screen.getByRole('button', { name: 'Change avatar' });
    expect(avatar).toBeDisabled();
    expect(avatar).toHaveAttribute('aria-describedby', note.id);
    expect(screen.queryByRole('button', { name: 'Add banner' })).not.toBeInTheDocument();
  });

  it('a guest can still remove a banner stored before the rule existed', () => {
    bannerResponds(200, { bannerUrl: null });
    renderBody(makeUser({ isGuest: true, email: null, bannerUrl: 'data:image/png;base64,AAAA' }));

    expect(screen.getByRole('button', { name: 'Remove banner' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Change banner' })).not.toBeInTheDocument();
  });

  it('says it in Turkish too', () => {
    bannerResponds(200, {});
    renderBody(makeUser({ isGuest: true, email: null }), 'tr');

    expect(screen.getByText('Misafirler avatar ya da afiş ekleyemez. Kendi görsellerini kullanmak için bir hesap oluştur.')).toBeInTheDocument();
  });

  it('an account sees the upload controls and no guest note', () => {
    bannerResponds(200, {});
    renderBody(makeUser());

    expect(screen.getByRole('button', { name: 'Add banner' })).toBeEnabled();
    expect(screen.queryByText(/Guests can't add/)).not.toBeInTheDocument();
  });
});

describe('ProfileBody — refused uploads are explained in the viewer\'s language', () => {
  it('429 upload_budget_exceeded', async () => {
    bannerResponds(429, { error: 'Daily image upload limit reached for your network. Try again later.', code: 'upload_budget_exceeded' });
    renderBody(makeUser());
    await pickBannerFile();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "You've reached today's image upload limit for your network. Try again tomorrow."
    );
  });

  it('403 guest_upload_forbidden (Turkish)', async () => {
    bannerResponds(403, { error: 'Guest accounts cannot upload images.', code: 'guest_upload_forbidden' });
    renderBody(makeUser(), 'tr');
    await pickBannerFile('Afişi kaydet');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Misafirler avatar ya da afiş ekleyemez. Kendi görsellerini kullanmak için bir hesap oluştur.'
    );
  });
});

describe('ProfileBody — a new banner', () => {
  it('goes up as the framed picture and shows on the preview', async () => {
    const fetchMock = bannerResponds(200, { bannerUrl: 'data:image/webp;base64,AAAA' });
    renderBody(makeUser());
    await pickBannerFile();

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/banner')) as unknown as [string, RequestInit];
    expect(JSON.parse(String(call[1].body))).toEqual({ dataUrl: 'data:image/webp;base64,AAAA' });
    expect(screen.getByRole('button', { name: 'Remove banner' })).toBeInTheDocument();
  });
});

// The preview's band is positioned (its shade sits over it), so the avatar
// row must be too, or the band paints over the avatar's top half. The
// profile colour is a ring inside the avatar's cut-out, as on the card.
describe('ProfileBody — preview avatar over the band', () => {
  it('stacks the avatar row above the band and keeps the colour ring inside the cut-out', () => {
    bannerResponds(200, {});
    renderBody(makeUser({ accentColor: '#f43f5e' }));

    const preview = screen.getByTestId('profile-preview');
    expect(preview.querySelector('[data-preview-band="#f43f5e"]')).toBeTruthy();
    const identity = preview.querySelector<HTMLElement>('[data-preview-identity]')!;
    expect(identity.className.split(' ')).toContain('relative');
    const avatar = preview.querySelector<HTMLElement>('[data-preview-avatar]')!;
    const ring = avatar.querySelector<HTMLElement>('[data-preview-accent-ring]')!;
    expect(ring.className).toContain('inset-[5px]');
    expect(ring.style.boxShadow).toContain('2px');
    // Nothing drawn outside the avatar's edge any more.
    for (const el of [avatar, ...Array.from(avatar.children)] as HTMLElement[]) {
      if (el !== ring) expect(el.style.boxShadow).toBe('');
    }
  });

  it('draws no ring without a profile colour', () => {
    bannerResponds(200, {});
    renderBody(makeUser());
    expect(screen.getByTestId('profile-preview').querySelector('[data-preview-accent-ring]')).toBeNull();
  });
});
