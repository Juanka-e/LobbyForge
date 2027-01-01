// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/client';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import RolesClient, { movedRolePosition, NEW_ROLE_POSITION, type RoleView } from '../RolesClient';

const SERVER = '11111111-1111-4111-8111-111111111111';
const role = (name: string, position: number, patch: Partial<RoleView> = {}): RoleView => ({
  id: name,
  serverId: SERVER,
  name,
  color: '#7c8cff',
  icon: null,
  displaySeparately: false,
  position,
  permissions: [],
  memberCount: 1,
  createdAt: `2026-01-0${(position % 9) + 1}T00:00:00.000Z`,
  ...patch,
});
const ROLES = [
  role('@admin', 100, { permissions: ['administrator'] }),
  role('Moderator', 2, { color: null, permissions: ['kick_members'] }),
  role('VIP', 1),
  role('@everyone', 0),
];

let calls: Array<{ method: string; url: string; body: Record<string, unknown> }>;
beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      if (method !== 'GET') calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : {} });
      return Response.json(method === 'GET' ? { roles: ROLES } : { role: ROLES[1], ok: true });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

const page = () =>
  render(
    <I18nProvider {...providerPropsFor('en')}>
      <RolesClient serverId={SERVER} initialRoles={ROLES} />
    </I18nProvider>
  );

describe('role order', () => {
  it('puts a new role under every other, so it outranks nobody', () => {
    const others = ROLES.filter((role) => role.name !== '@everyone').map((role) => role.position);
    expect(NEW_ROLE_POSITION).toBeLessThanOrEqual(Math.min(...others));
    expect(NEW_ROLE_POSITION).toBeGreaterThan(0);
  });

  it('moves past the neighbour, and never past @everyone', () => {
    expect(movedRolePosition(ROLES, 'Moderator', -1)).toBe(100);
    expect(movedRolePosition(ROLES, 'Moderator', 1)).toBe(1);
    expect(movedRolePosition(ROLES, 'VIP', 1)).toBeNull();
    expect(movedRolePosition(ROLES, '@admin', -1)).toBeNull();
    expect(movedRolePosition([role('a', 4), role('b', 4), role('@everyone', 0)], 'b', -1)).toBe(5);
  });
});

it('editing a role without a colour does not give it one', async () => {
  page();
  fireEvent.click(screen.getByRole('button', { name: 'Edit Moderator' }));
  const dialog = screen.getByRole('dialog', { name: 'Edit Moderator' });
  expect(within(dialog).getByRole('radio', { name: 'No colour' })).toBeChecked();
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Ban Members' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({ method: 'PATCH', body: { color: null, name: 'Moderator', permissions: ['kick_members', 'ban_members'] } });
  expect(calls[0]!.body).not.toHaveProperty('position');
});

it('warns what Administrator means, and shows every permission as given', () => {
  page();
  fireEvent.click(screen.getByRole('button', { name: 'Create role' }));
  const dialog = screen.getByRole('dialog', { name: 'Create role' });
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Administrator' }));
  expect(within(dialog).getByText(/can do everything/)).toBeInTheDocument();
  expect(within(dialog).getByRole('checkbox', { name: 'Ban Members' })).toBeChecked();
  expect(within(dialog).getByRole('checkbox', { name: 'Ban Members' })).toBeDisabled();
});

it('@everyone keeps its name and can be neither moved nor deleted', () => {
  page();
  expect(screen.queryByRole('button', { name: 'Delete @everyone' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Move @everyone up' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Edit @everyone' }));
  expect(screen.getByLabelText('Name')).toBeDisabled();
});
