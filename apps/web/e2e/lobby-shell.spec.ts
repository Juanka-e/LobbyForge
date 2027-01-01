/**
 * The lobby shell through the real app (docs/superpowers/specs/
 * 2027-01-01-lobby-redesign-design.md):
 *
 *   - someone in voice shows under "Live now" in another lobby, and its
 *     Join button joins that room;
 *   - Ctrl+K finds a channel and opens it;
 *   - search finds a message from a channel that is not open, and choosing
 *     it opens that channel at the message;
 *   - a message in another channel marks it unread; opening it clears that;
 *   - a join that hangs can be given up;
 *   - on a phone the members panel opens over the chat and closes again.
 *
 * Runs only against a compose stack (LF_E2E_BASE_URL). Everything it makes
 * is removed at the end.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { resetRateLimits } from './helpers/auth';
import {
  accountMember,
  baseUrl,
  createChannel,
  deleteChannel,
  FAKE_MEDIA_ARGS,
  firstServerId,
  ORIGIN,
  ownerContext,
  send,
  type Person,
} from './helpers/stack';

test.skip(!baseUrl, 'Runs only against the compose stack (set LF_E2E_BASE_URL).');
test.describe.configure({ mode: 'serial', timeout: 120_000 });

const CONTEXT = { viewport: { width: 1280, height: 800 }, colorScheme: 'dark' as const, permissions: ['microphone'] };
const RUN = Date.now().toString(36);
const QUIET = `quiet-${RUN}`;
const BUSY = `busy-${RUN}`;
const ROOM = `room-${RUN}`;
const NEEDLE = `lighthouse${RUN}`;
const LIVE = { timeout: 20_000 };

function sidebar(page: Page) {
  return page.getByRole('navigation', { name: 'Servers and channels' });
}

function channelButton(page: Page, name: string) {
  return sidebar(page).locator('button[data-mobile-nav-close]').filter({ has: page.getByText(name, { exact: true }) });
}

/** The open channel's name in the header. */
function heading(page: Page, name: string) {
  return page.getByRole('heading', { level: 2, name, exact: true });
}

test.describe('lobby shell', () => {
  let browser: Browser;
  let owner: Person;
  let nils: Person;
  let ownerPage: Page;
  let nilsPage: Page;
  let serverId = '';
  let busyId = '';
  const channelIds: string[] = [];

  async function openChannel(page: Page, name: string) {
    await page.goto(`/lobby?server=${serverId}`);
    await expect(page.locator('aside [data-user-popover-anchor]').first()).toBeVisible(LIVE);
    // The list is rendered by the server; a click before React took over does nothing.
    await expect(async () => {
      await channelButton(page, name).click();
      await expect(heading(page, name)).toBeVisible({ timeout: 1_500 });
    }).toPass(LIVE);
  }

  async function post(person: Person, channelId: string, content: string) {
    const res = await send(() =>
      person.api.post(`/api/servers/${serverId}/channels/${channelId}/messages`, { headers: ORIGIN, data: { content } })
    );
    expect(res.status(), await res.text()).toBe(201);
  }

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(180_000);
    resetRateLimits();
    browser = await playwright.chromium.launch({ args: [...FAKE_MEDIA_ARGS] });
    owner = await ownerContext(browser, CONTEXT);
    serverId = await firstServerId(owner.api);
    nils = await accountMember(browser, owner.api, serverId, 'Nils Berg', CONTEXT);
    busyId = await createChannel(owner.api, serverId, BUSY, 'text');
    channelIds.push(await createChannel(owner.api, serverId, QUIET, 'text'), busyId, await createChannel(owner.api, serverId, ROOM, 'voice'));
    ownerPage = await owner.ctx.newPage();
    nilsPage = await nils.ctx.newPage();
  });

  test.afterAll(async () => {
    for (const id of channelIds) await deleteChannel(owner.api, serverId, id);
    await browser?.close();
  });

  test('someone in voice is live in other lobbies, one click away', async () => {
    await Promise.all([openChannel(ownerPage, QUIET), openChannel(nilsPage, QUIET)]);
    await channelButton(ownerPage, ROOM).click();
    await expect(ownerPage.getByTestId('voice-panel')).toContainText('Voice Connected', LIVE);

    const strip = nilsPage.getByTestId('live-strip');
    await expect(strip).toContainText(ROOM, LIVE);
    await strip.getByRole('button', { name: `Join ${ROOM}` }).click();
    await expect(nilsPage.getByTestId('voice-panel')).toContainText('Voice Connected', LIVE);

    for (const page of [nilsPage, ownerPage]) {
      await page.getByTestId('voice-panel').getByRole('button', { name: 'Disconnect from voice' }).click();
      await expect(page.getByTestId('voice-panel')).toHaveCount(0);
    }
  });

  test('a join that hangs can be given up', async () => {
    await openChannel(nilsPage, QUIET);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await nilsPage.route('**/api/livekit/token', async (route) => {
      await held;
      await route.abort().catch(() => undefined);
    });
    await channelButton(nilsPage, ROOM).click();
    const panel = nilsPage.getByTestId('voice-panel');
    await expect(panel).toContainText('Connecting');
    await panel.getByRole('button', { name: 'Disconnect from voice' }).click();
    await expect(panel).toHaveCount(0);
    release();
    await nilsPage.unroute('**/api/livekit/token');
    // The abandoned answer changes nothing later either.
    await nilsPage.waitForTimeout(500);
    await expect(panel).toHaveCount(0);
  });

  test('Ctrl+K opens a channel by name', async () => {
    await openChannel(nilsPage, QUIET);
    await nilsPage.keyboard.press('Control+k');
    const field = nilsPage.getByRole('combobox', { name: 'Jump to' });
    await field.fill(BUSY);
    await nilsPage.keyboard.press('Enter');
    await expect(field).toHaveCount(0);
    await expect(heading(nilsPage, BUSY)).toBeVisible(LIVE);
  });

  test('a message elsewhere marks its channel unread; search finds it and opens it', async () => {
    await openChannel(nilsPage, QUIET);
    await expect(channelButton(nilsPage, BUSY)).not.toHaveAttribute('data-unread', 'true');
    await post(owner, busyId, `The ${NEEDLE} is lit`);
    await expect(channelButton(nilsPage, BUSY)).toHaveAttribute('data-unread', 'true', LIVE);

    await nilsPage.getByRole('button', { name: 'Search messages' }).click();
    const panel = nilsPage.getByTestId('search-panel');
    await panel.getByRole('searchbox').fill(NEEDLE);
    await panel.getByRole('button').filter({ hasText: NEEDLE }).first().click(LIVE);
    await expect(heading(nilsPage, BUSY)).toBeVisible(LIVE);
    await expect(nilsPage.locator('main').getByText(`The ${NEEDLE} is lit`).first()).toBeVisible(LIVE);
    await expect(channelButton(nilsPage, BUSY)).not.toHaveAttribute('data-unread', 'true', LIVE);
  });

  test('on a phone the members panel opens over the chat and closes', async () => {
    await nilsPage.setViewportSize({ width: 390, height: 844 });
    await nilsPage.goto(`/lobby?server=${serverId}`);
    await nilsPage.getByRole('button', { name: 'Show members' }).click();
    const member = nilsPage.locator('aside [data-user-popover-anchor]').filter({ hasText: 'Nils Berg' }).first();
    await expect(member).toBeVisible();
    await nilsPage.keyboard.press('Escape');
    await expect(member).toBeHidden();
  });
});
