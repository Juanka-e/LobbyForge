/**
 * Lobby polish through the real lobby (docs/PROFILES.md, docs/REALTIME.md
 * "Lobby structure"):
 *
 *   - the members panel: names at 14px, group headings at 12px, a custom
 *     status under the name (they used to fall back to the page's 16px —
 *     `font-label-*` only names a font); the sidebar's group headings too;
 *   - the profile card and the Settings preview: the avatar sits above the
 *     band (the preview's band used to paint over its top half once a
 *     profile colour made it opaque);
 *   - a channel made, renamed or deleted, and an app enabled or disabled,
 *     reach every open lobby of the community without a reload — also the
 *     owner's own lobby behind the settings window;
 *   - screenshots in dark and light.
 *
 * Runs only against a compose stack (LF_E2E_BASE_URL). Everything it makes
 * is removed at the end.
 */
import { join } from 'node:path';
import { expect, test, type Browser, type Locator, type Page, type TestInfo } from '@playwright/test';
import { resetRateLimits } from './helpers/auth';
import {
  accountMember,
  baseUrl,
  deleteChannel,
  FAKE_MEDIA_ARGS,
  firstServerId,
  json,
  ORIGIN,
  ownerContext,
  send,
  SHOT_DIR,
  type Person,
} from './helpers/stack';

test.skip(!baseUrl, 'Runs only against the compose stack (set LF_E2E_BASE_URL).');
test.describe.configure({ mode: 'serial', timeout: 150_000 });

const CONTEXT = {
  viewport: { width: 1280, height: 800 },
  colorScheme: 'dark' as const,
  permissions: ['microphone', 'camera'],
};
const RUN = Date.now().toString(36);
const IVY = 'Ivy Novak';
const OMAR = 'Omar Reyes';
const ACCENT = '#f43f5e';
const STATUS = 'Charting the coast';
const TEXT_CHANNEL = `live-${RUN}`;
const RENAMED = `live-renamed-${RUN}`;
const VOICE_CHANNEL = `live-voice-${RUN}`;
const ACTIVITY_CHANNEL = `live-games-${RUN}`;
const MODAL_CHANNEL = `from-settings-${RUN}`;
const APP = 'quiz';

function shotPath(testInfo: TestInfo, file: string): string {
  return SHOT_DIR ? join(SHOT_DIR, file) : testInfo.outputPath(file);
}

async function shoot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: shotPath(testInfo, `${name}-${colorScheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'dark' });
}

function memberRow(page: Page, name: string) {
  return page.locator('aside [data-user-popover-anchor]').filter({ hasText: name }).first();
}

function card(page: Page, name: string) {
  return page.locator('[data-profile-card]').and(page.getByRole('dialog', { name: `${name} profile` }));
}

function sidebar(page: Page) {
  return page.getByRole('navigation', { name: 'Servers and channels' });
}

function channelButton(page: Page, name: string) {
  return sidebar(page).locator('button[data-mobile-nav-close]').filter({ has: page.getByText(name, { exact: true }) });
}

async function fontSize(locator: Locator): Promise<string> {
  return locator.evaluate((el) => getComputedStyle(el).fontSize);
}

/** Whether the top of this avatar is what the page shows there (nothing painted over it). */
async function avatarTopIsVisible(avatar: Locator): Promise<boolean> {
  return avatar.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + 8);
    return Boolean(hit && el.contains(hit));
  });
}

/** A page-lifetime marker: still there afterwards means no reload happened. */
async function markPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __lfNoReload?: boolean }).__lfNoReload = true;
  });
}

async function stillSamePage(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { __lfNoReload?: boolean }).__lfNoReload === true);
}

async function appsCount(page: Page): Promise<number> {
  const badge = sidebar(page).getByTestId('lobby-apps-count');
  return (await badge.count()) === 0 ? 0 : Number(await badge.innerText());
}

test.describe('lobby polish', () => {
  let browser: Browser;
  let owner: Person;
  let serverId = '';
  let ivy: Person & { page: Page };
  let omar: Person & { page: Page };
  let ownerPage: Page;
  const channelIds: string[] = [];
  let appWasEnabled: boolean | null = null;

  async function openLobby(page: Page) {
    await page.goto(`/lobby?server=${serverId}`);
    await expect(page.locator('aside [data-user-popover-anchor]').first()).toBeVisible({ timeout: 20_000 });
  }

  async function createChannel(name: string, type: 'text' | 'voice' | 'activity'): Promise<string> {
    const res = await send(() => owner.api.post(`/api/servers/${serverId}/channels`, { headers: ORIGIN, data: { name, type } }));
    expect(res.status(), `create #${name}: ${await res.text()}`).toBe(201);
    const id = (await json<{ channel: { id: string } }>(res)).channel.id;
    channelIds.push(id);
    return id;
  }

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(300_000);
    resetRateLimits();
    browser = await playwright.chromium.launch({ args: [...FAKE_MEDIA_ARGS] });
    owner = await ownerContext(browser, CONTEXT);
    serverId = await firstServerId(owner.api);
    const i = await accountMember(browser, owner.api, serverId, IVY, CONTEXT);
    const o = await accountMember(browser, owner.api, serverId, OMAR, CONTEXT);
    ivy = { ...i, page: await i.ctx.newPage() };
    omar = { ...o, page: await o.ctx.newPage() };
    ownerPage = await owner.ctx.newPage();

    // Ivy's photo: a flat colour with her initials.
    const drawing = await owner.ctx.newPage();
    await drawing.setContent('<!doctype html><title>draw</title>');
    const dataUrl = await drawing.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#0ea5e9';
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = '#ffffff';
      g.font = 'bold 110px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('IN', 128, 136);
      return canvas.toDataURL('image/png');
    });
    await drawing.close();
    const uploaded = await send(() => ivy.api.post('/api/users/me/avatar', { headers: ORIGIN, data: { dataUrl } }));
    expect(uploaded.status(), await uploaded.text()).toBe(200);
    const profile = await send(() =>
      ivy.api.patch('/api/users/me/profile', { headers: ORIGIN, data: { accentColor: ACCENT, statusText: STATUS } })
    );
    expect(profile.status(), await profile.text()).toBe(200);

    const apps = await json<{ apps: Array<{ id: string; enabled: boolean }> }>(
      await send(() => owner.api.get(`/api/servers/${serverId}/apps`))
    );
    appWasEnabled = apps.apps.find((app) => app.id === APP)?.enabled ?? false;
  });

  test.afterAll(async () => {
    if (owner && serverId) {
      for (const p of [ivy, omar]) {
        if (p?.uid) await send(() => owner.api.delete(`/api/servers/${serverId}/members/${p.uid}`, { headers: ORIGIN })).catch(() => undefined);
      }
      for (const id of channelIds) await deleteChannel(owner.api, serverId, id);
      if (appWasEnabled !== null) {
        await send(() =>
          owner.api.post(`/api/servers/${serverId}/apps`, { headers: ORIGIN, data: { pluginId: APP, enabled: appWasEnabled } })
        ).catch(() => undefined);
      }
    }
    for (const p of [ivy, omar]) await p?.ctx.close().catch(() => undefined);
    await owner?.ctx.close().catch(() => undefined);
    await browser?.close();
  });

  test('the members panel reads at its own size and the avatar sits above the band', async ({}, testInfo) => {
    await openLobby(ivy.page);
    await openLobby(omar.page);
    const row = memberRow(omar.page, IVY);
    await expect(row).toBeVisible({ timeout: 20_000 });

    // 14px names, 12px headings (they were the page's 16px); the custom status under the name.
    expect(await fontSize(row.getByText(IVY, { exact: true }))).toBe('14px');
    expect(await fontSize(omar.page.locator('aside h3').first())).toBe('12px');
    await expect(row.getByText(STATUS)).toBeVisible();
    expect(await fontSize(sidebar(omar.page).getByRole('heading', { name: 'Text Channels' }))).toBe('12px');
    await shoot(omar.page, testInfo, 'members-panel');

    // The card: the avatar's top half is the avatar, not the band.
    await row.click();
    await expect(card(omar.page, IVY)).toBeVisible();
    await omar.page.waitForTimeout(400);
    expect(await avatarTopIsVisible(card(omar.page, IVY).locator('[data-profile-avatar]'))).toBe(true);
    await shoot(omar.page, testInfo, 'profile-card');
    await omar.page.keyboard.press('Escape');

    // Settings → Profile preview: the same with the colour as an opaque band.
    await ivy.page.goto('/settings/profile');
    const preview = ivy.page.getByTestId('profile-preview');
    await expect(preview).toBeVisible({ timeout: 20_000 });
    await expect(preview.locator(`[data-preview-band="${ACCENT}"]`)).toBeVisible();
    expect(await avatarTopIsVisible(preview.locator('[data-preview-avatar]'))).toBe(true);
    await preview.screenshot({ path: shotPath(testInfo, 'settings-preview.png') });
  });

  test('a channel made, renamed or deleted reaches an open lobby without a reload', async () => {
    await openLobby(omar.page);
    await markPage(omar.page);

    const textId = await createChannel(TEXT_CHANNEL, 'text');
    await createChannel(VOICE_CHANNEL, 'voice');
    await createChannel(ACTIVITY_CHANNEL, 'activity');
    await expect(channelButton(omar.page, TEXT_CHANNEL)).toBeVisible({ timeout: 15_000 });
    await expect(channelButton(omar.page, VOICE_CHANNEL)).toBeVisible({ timeout: 15_000 });
    await expect(channelButton(omar.page, ACTIVITY_CHANNEL)).toBeVisible({ timeout: 15_000 });
    expect(await stillSamePage(omar.page)).toBe(true);

    // Omar opens it; the owner renames it: the list and the open chat follow.
    await channelButton(omar.page, TEXT_CHANNEL).click();
    await expect(omar.page.getByRole('combobox', { name: `Message #${TEXT_CHANNEL}` })).toBeVisible();
    const renamed = await send(() =>
      owner.api.patch(`/api/servers/${serverId}/channels/${textId}`, { headers: ORIGIN, data: { name: RENAMED } })
    );
    expect(renamed.status(), await renamed.text()).toBe(200);
    await expect(channelButton(omar.page, RENAMED)).toBeVisible({ timeout: 15_000 });
    await expect(channelButton(omar.page, TEXT_CHANNEL)).toHaveCount(0);
    await expect(omar.page.getByRole('combobox', { name: `Message #${RENAMED}` })).toBeVisible({ timeout: 15_000 });

    // Deleted while open: it leaves the list and the chat moves to the first channel.
    await deleteChannel(owner.api, serverId, textId);
    channelIds.splice(channelIds.indexOf(textId), 1);
    await expect(channelButton(omar.page, RENAMED)).toHaveCount(0, { timeout: 15_000 });
    await expect(omar.page.getByRole('combobox', { name: 'Message #general' })).toBeVisible({ timeout: 15_000 });
    expect(await stillSamePage(omar.page)).toBe(true);
  });

  test('the owner’s own lobby behind the settings window follows, and so does everyone else’s', async ({}, testInfo) => {
    await openLobby(ownerPage);
    await openLobby(omar.page);
    await markPage(ownerPage);
    await markPage(omar.page);

    // Community menu → Channels opens over the lobby.
    await ownerPage.getByRole('button', { name: /open the community menu/ }).click();
    await ownerPage.getByRole('menuitem', { name: 'Channels' }).click();
    const settings = ownerPage.getByRole('dialog', { name: /settings/i });
    await expect(settings.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    await settings.getByRole('button', { name: 'Create channel' }).click();
    const form = ownerPage.getByRole('dialog', { name: 'Create channel' });
    await form.getByLabel('Name', { exact: true }).fill(MODAL_CHANNEL);
    await form.getByRole('button', { name: 'Create', exact: true }).click();
    const createdNotice = settings.getByText(`${MODAL_CHANNEL} was created.`);
    await expect(createdNotice).toBeVisible({ timeout: 15_000 });
    const created = (await json<{ channels: Array<{ id: string; name: string }> }>(
      await send(() => owner.api.get(`/api/servers/${serverId}/channels`))
    )).channels.find((c) => c.name === MODAL_CHANNEL);
    expect(created, 'the channel exists').toBeTruthy();
    channelIds.push(created!.id);

    // The other member sees it at once; the window stays open while the lobby behind it renders.
    await expect(channelButton(omar.page, MODAL_CHANNEL)).toBeVisible({ timeout: 15_000 });
    await expect(channelButton(ownerPage, MODAL_CHANNEL)).toHaveCount(1, { timeout: 15_000 });
    await expect(createdNotice).toBeVisible();

    // Closing the window shows it, with no reload in between.
    await settings.getByRole('button', { name: 'Close settings' }).click();
    await expect(settings).toHaveCount(0);
    await expect(channelButton(ownerPage, MODAL_CHANNEL)).toBeVisible({ timeout: 15_000 });
    expect(await stillSamePage(ownerPage)).toBe(true);
    expect(await stillSamePage(omar.page)).toBe(true);
    await shoot(ownerPage, testInfo, 'lobby-new-channel');
  });

  test('an app enabled or disabled reaches the Activities list without a reload', async () => {
    await openLobby(omar.page);
    await markPage(omar.page);
    const before = await appsCount(omar.page);

    const setApp = async (enabled: boolean) => {
      const res = await send(() =>
        owner.api.post(`/api/servers/${serverId}/apps`, { headers: ORIGIN, data: { pluginId: APP, enabled } })
      );
      expect(res.status(), await res.text()).toBe(200);
    };
    if (appWasEnabled) {
      await setApp(false);
      await expect.poll(() => appsCount(omar.page), { timeout: 15_000 }).toBe(before - 1);
      await setApp(true);
      await expect.poll(() => appsCount(omar.page), { timeout: 15_000 }).toBe(before);
    } else {
      await setApp(true);
      await expect.poll(() => appsCount(omar.page), { timeout: 15_000 }).toBe(before + 1);
      await expect(sidebar(omar.page).getByText('Play together')).toBeVisible();
      await setApp(false);
      await expect.poll(() => appsCount(omar.page), { timeout: 15_000 }).toBe(before);
    }
    expect(await stillSamePage(omar.page)).toBe(true);
  });
});
