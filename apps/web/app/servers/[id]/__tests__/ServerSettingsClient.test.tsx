// @vitest-environment happy-dom
/**
 * A community's settings page draws only what its viewer may use: the
 * page lets in Manage Community holders, and hands over the rest of what
 * they may do. No "Owner only" buttons, no tab that would only be refused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/client';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import ServerSettingsClient, {
  policyNeedsApproval,
  signUpOf,
  visibleTabs,
  withApproval,
  withSignUp, type ServerSettingsViewer } from '../ServerSettingsClient';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const SERVER = '00000000-0000-4000-8000-0000000000aa';
const OWNER = '00000000-0000-4000-8000-000000000001';
const ME = '00000000-0000-4000-8000-000000000002';
const ADA = '00000000-0000-4000-8000-000000000003';

const NOTHING_ELSE: ServerSettingsViewer['can'] = {
  manageChannels: false,
  kickMembers: false,
  createInvite: false,
  viewAuditLog: false,
  manageRoles: false,
};

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  if (url === `/api/servers/${SERVER}`) return json({ server: { id: SERVER, name: 'Night Owls', ownerUserId: OWNER } });
  if (url.endsWith('/channels')) return json({ channels: [{ id: 'c1', serverId: SERVER, name: 'general', type: 'text', position: 0, topic: null }] });
  // Ids and roles come from /members, names from /lobby-members.
  if (url.endsWith('/lobby-members'))
    return json({
      members: [
        { id: OWNER, name: 'Olivia', avatarUrl: null },
        { id: ME, name: 'Me', avatarUrl: null },
        { id: ADA, name: 'Ada', avatarUrl: null },
      ],
    });
  if (url.endsWith('/members'))
    return json({
      members: [
        { userId: OWNER, isOwner: true, roleId: null },
        { userId: ME, isOwner: false, roleId: null },
        { userId: ADA, isOwner: false, roleId: null },
      ],
    });
  if (url.endsWith('/roles')) return json({ roles: [] });
  if (url.endsWith('/invites')) return json({ invites: [] });
  if (url.endsWith('/apps'))
    return json({
      apps: [{ id: 'poll', name: 'Poll', version: '1.0.0', type: 'game', catalog: null, installed: false, enabled: false, settings: {}, installedAt: null }],
    });
  if (url.endsWith('/access-policy'))
    return json({
      accessPolicy: {
        joinPolicy: 'invite_only',
        externalIdentity: 'off',
        localAccount: 'allow_local_email_password',
        accountLinking: 'allow_link',
        requireApprovalForFirstJoin: false,
        updatedAt: null,
      },
    });
  if (url.endsWith('/bots')) return json({ bots: [] });
  return new Response('{}', { status: 404 });
});

function renderAs(can: Partial<ServerSettingsViewer['can']>, initialTab: 'overview' | 'apps' | 'access' | 'invites' | 'audit' = 'overview') {
  return render(
    <I18nProvider {...providerPropsFor('en')}>
      <ServerSettingsClient
        serverId={SERVER}
        viewer={{ userId: ME, isOwner: false, can: { ...NOTHING_ELSE, ...can } }}
        initialTab={initialTab}
      />
    </I18nProvider>
  );
}

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('tabs', () => {
  it('hides Invites without Create Invite and Audit Log without View Audit Log', () => {
    expect(visibleTabs(NOTHING_ELSE)).toEqual(['overview', 'apps', 'access', 'bots', 'roles']);
    expect(visibleTabs({ ...NOTHING_ELSE, createInvite: true, viewAuditLog: true })).toEqual([
      'overview',
      'apps',
      'access',
      'bots',
      'roles',
      'invites',
      'audit',
    ]);
  });

  it('draws only those tabs, and opens the overview instead of a hidden one', async () => {
    renderAs({}, 'audit');
    expect(await screen.findByRole('heading', { level: 2, name: 'Overview' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Invites/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Audit Log/ })).toBeNull();
    // The invites route would refuse this viewer, so it is not asked.
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/invites'))).toBe(false);
  });
});

describe('controls', () => {
  it('offers no Add channel or Kick to a manager without those permissions', async () => {
    renderAs({});
    await screen.findByText('Ada');
    expect(screen.queryByRole('button', { name: 'Add channel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Kick' })).toBeNull();
    expect(screen.queryByText(/Owner only/)).toBeNull();
  });

  it('offers Kick on others — never the owner or yourself — with Kick Members', async () => {
    renderAs({ kickMembers: true, manageChannels: true });
    await screen.findByText('Ada');
    expect(screen.getAllByRole('button', { name: 'Kick' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Add channel' })).toBeInTheDocument();
  });

  it('puts "who can create polls" on the Poll card, read-only without Manage Roles', async () => {
    renderAs({}, 'apps');
    const group = await screen.findByRole('group', { name: 'Who can create polls in text channels' });
    expect(group).toHaveTextContent('Changing this needs Manage Roles.');
    expect(group).toHaveTextContent('This community has no roles yet.');
  });

  it('an app that can post chat lines gets "App messages go to": nowhere, or a text channel', async () => {
    const posts: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/apps') && init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)));
          return new Response('{}', { status: 200 });
        }
        if (url.endsWith('/apps')) {
          const app = (id: string, effectPermissions: string[]) => ({
            id,
            name: id,
            version: '1.0.0',
            type: 'game',
            catalog: null,
            installed: true,
            enabled: true,
            settings: { defaultMaxPlayers: 8 },
            effectPermissions,
            installedAt: null,
          });
          return new Response(JSON.stringify({ apps: [app('sandbox-buzzer', ['timers', 'chat']), app('dice', ['timers'])] }), { status: 200 });
        }
        if (url.endsWith('/channels')) {
          return new Response(
            JSON.stringify({
              channels: [
                { id: 'c1', serverId: SERVER, name: 'general', type: 'text', position: 0, topic: null },
                { id: 'v1', serverId: SERVER, name: 'Lounge', type: 'voice', position: 1, topic: null },
              ],
            }),
            { status: 200 }
          );
        }
        return fetchMock(input);
      })
    );
    renderAs({}, 'apps');
    const select = (await screen.findByLabelText('App messages go to')) as HTMLSelectElement;
    // Only one app can post; only text channels are offered.
    expect(screen.getAllByLabelText('App messages go to')).toHaveLength(1);
    expect([...select.options].map((o) => o.textContent)).toEqual(["Nowhere (don't post)", '#general']);
    expect(select.value).toBe('');
    fireEvent.change(select, { target: { value: 'c1' } });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ pluginId: 'sandbox-buzzer', settings: { defaultMaxPlayers: 8, chatChannelId: 'c1' } });
  });

  it('lets a non-owner manager install apps and save the access policy', async () => {
    renderAs({}, 'apps');
    const install = await screen.findByRole('button', { name: /Install/ });
    expect(install).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /^.*Access$/ }));
    expect(await screen.findByRole('button', { name: 'Save access policy' })).toBeEnabled();
  });
});

describe('roles', () => {
  // The members API names each member's DISPLAY role (the highest other
  // than @everyone) in `roleId`; counting that alone hid every holder of a
  // lower role, and the A-to-Z run's fix moved @everyone out of it.
  it('counts every holder of a role, and everyone for @everyone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
        if (url.endsWith('/members'))
          return json({
            members: [
              { userId: OWNER, isOwner: true, roleId: null, roleIds: [] },
              { userId: ME, isOwner: false, roleId: 'r-mod', roleIds: ['r-everyone', 'r-vip', 'r-mod'] },
              { userId: ADA, isOwner: false, roleId: 'r-vip', roleIds: ['r-everyone', 'r-vip'] },
            ],
          });
        if (url.endsWith('/roles'))
          return json({
            roles: [
              { id: 'r-mod', name: 'Moderator', color: null, position: 5, permissions: [] },
              { id: 'r-vip', name: 'VIP', color: null, position: 2, permissions: [] },
              { id: 'r-everyone', name: '@everyone', color: null, position: 0, permissions: [] },
            ],
          });
        return fetchMock(input);
      })
    );
    renderAs({});
    await screen.findByText('Ada');
    fireEvent.click(screen.getByRole('button', { name: /Roles$/ }));
    const countOf = async (name: string) => (await screen.findByRole('cell', { name })).nextElementSibling?.textContent;
    expect(await countOf('Moderator')).toBe('1');
    expect(await countOf('VIP')).toBe('2');
    expect(await countOf('@everyone')).toBe('3');
  });
});

describe('access policy', () => {
  const open = {
    joinPolicy: 'public_self_register',
    externalIdentity: 'off',
    localAccount: 'allow_local_email_password',
    accountLinking: 'allow_link',
    requireApprovalForFirstJoin: false,
    updatedAt: null,
  } as const;

  it('reads what the server acts on out of the stored fields', () => {
    expect(signUpOf(open)).toBe('open');
    expect(signUpOf({ ...open, joinPolicy: 'guest_allowed' })).toBe('invite');
    expect(signUpOf({ ...open, localAccount: 'guest_only_invites' })).toBe('closed');
    expect(policyNeedsApproval(open)).toBe(false);
    expect(policyNeedsApproval({ ...open, joinPolicy: 'public_with_approval' })).toBe(true);
    expect(policyNeedsApproval({ ...open, accountLinking: 'require_admin_approval_first_join' })).toBe(true);
  });

  it('turns approval off in every field that asks for it', () => {
    const all = { ...open, joinPolicy: 'public_with_approval', accountLinking: 'require_admin_approval_first_join', requireApprovalForFirstJoin: true } as const;
    const off = withApproval(all, false);
    expect(policyNeedsApproval(off)).toBe(false);
    expect(signUpOf(off)).toBe('open');
  });

  it('keeps approval on when only the sign-up choice changes', () => {
    const next = withSignUp({ ...open, joinPolicy: 'public_with_approval' }, 'invite');
    expect(signUpOf(next)).toBe('invite');
    expect(policyNeedsApproval(next)).toBe(true);
    expect(signUpOf(withSignUp(next, 'closed'))).toBe('closed');
    expect(signUpOf(withSignUp(withSignUp(next, 'closed'), 'open'))).toBe('open');
  });
});
