// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/client';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChannelsClient, { channelNeighbour, keepVisibility, type ChannelView } from '../ChannelsClient';

const SERVER = '11111111-1111-4111-8111-111111111111';
const channel = (id: string, type: ChannelView['type'], position: number, visibleToRoleIds: string[] = []): ChannelView => ({
  id,
  serverId: SERVER,
  name: id,
  type,
  position,
  pluginId: null,
  topic: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  visibleToRoleIds,
});

const CHANNELS = [channel('general', 'text', 0), channel('lounge', 'voice', 1), channel('staff', 'text', 2, ['r-mod'])];
const ROLES = [
  { id: 'r-mod', name: 'Moderator', position: 2 },
  { id: 'r-vip', name: 'VIP', position: 1 },
];

let calls: Array<{ method: string; url: string; body: unknown }>;

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined });
      // As the API answers: a channel without who can see it.
      const plain = CHANNELS.map(({ visibleToRoleIds: _roles, ...rest }) => rest);
      const body = method === 'GET' ? { channels: plain } : method === 'DELETE' ? { ok: true } : { channel: plain[0] };
      return new Response(JSON.stringify(body), { status: 200 });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const page = () =>
  render(
    <I18nProvider {...providerPropsFor('en')}>
      <ChannelsClient serverId={SERVER} initialChannels={CHANNELS} roles={ROLES} />
    </I18nProvider>
  );

describe('channel order', () => {
  it('moves inside the group the lobby shows, over channels of the other kind', () => {
    const text = CHANNELS.filter((c) => c.type === 'text');
    expect(channelNeighbour(text, 'general', 1)?.id).toBe('staff');
    expect(channelNeighbour(text, 'general', -1)).toBeNull();
  });

  it('sends the neighbour’s place', async () => {
    page();
    expect(screen.getByRole('button', { name: 'Move general up' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move general down' }));
    await waitFor(() => expect(calls[0]).toMatchObject({ method: 'PATCH', body: { position: 2 } }));
    expect(calls[0]!.url).toContain('/channels/general');
  });
});

describe('private channels', () => {
  it('keeps who can see a channel across a reload of the list', () => {
    const [general, , staff] = keepVisibility(
      CHANNELS.map(({ visibleToRoleIds: _roles, ...rest }) => rest),
      CHANNELS
    );
    expect(general!.visibleToRoleIds).toEqual([]);
    expect(staff!.visibleToRoleIds).toEqual(['r-mod']);
  });

  it('renaming one never touches its roles, even after the list was reloaded', async () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Move general down' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(screen.getByText('1 role')).toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit staff' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Edit staff' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit staff' });
    expect(within(dialog).getByRole('checkbox', { name: 'Moderator' })).toBeChecked();
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'crew' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    const rename = () => calls.filter((call) => call.method === 'PATCH')[1];
    await waitFor(() => expect(rename()).toMatchObject({ body: { name: 'crew', topic: null } }));
    expect(rename()!.body).not.toHaveProperty('visibleToRoleIds');
  });

  it('makes a private channel in one request, never open to everyone first', async () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Create channel' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'officers' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Moderator' }));
    fireEvent.submit(within(dialog).getByLabelText('Name').closest('form')!);
    await waitFor(() => expect(calls[0]).toMatchObject({ method: 'POST', body: { name: 'officers', visibleToRoleIds: ['r-mod'] } }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);
  });

  it('sends the roles when they change', async () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Edit general' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit general' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'VIP' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls[0]!.body).toMatchObject({ visibleToRoleIds: ['r-vip'] }));
    await waitFor(() => expect(screen.getAllByText('1 role')).toHaveLength(2));
  });
});

it('asks before deleting, and deletes nothing on Cancel', async () => {
  page();
  fireEvent.click(screen.getByRole('button', { name: 'Delete lounge' }));
  const question = screen.getByRole('dialog', { name: 'Delete lounge?' });
  await waitFor(() => expect(within(question).getByRole('button', { name: 'Cancel' })).toHaveFocus());
  fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }));
  expect(calls).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Delete lounge' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete channel' }));
  await waitFor(() => expect(calls[0]).toMatchObject({ method: 'DELETE' }));
});
