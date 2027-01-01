import { beforeEach, describe, expect, it, vi } from 'vitest';
import { maintenanceResponseForRequest } from '@/lib/maintenance-guard';

const isInstanceAdminRequest = vi.fn();
vi.mock('@lobbyforge/db', () => ({
  getEffectiveInstanceMaintenance: vi.fn(async () => ({
    maintenanceMode: true,
    maintenanceMessage: null,
    maintenanceStartedAt: null,
  })),
}));
vi.mock('@/lib/db', () => ({ getDb: () => ({}) }));
vi.mock('@/lib/admin-auth', () => ({ isInstanceAdminRequest }));

const ask = (path: string) => maintenanceResponseForRequest(new Request(`https://e.test${path}`));

beforeEach(() => {
  isInstanceAdminRequest.mockReset().mockResolvedValue(false);
});

describe('while maintenance is on', () => {
  it('members are refused, the administrator is not', async () => {
    expect((await ask('/api/servers'))?.status).toBe(503);
    isInstanceAdminRequest.mockResolvedValue(true);
    expect(await ask('/api/servers')).toBeNull();
  });

  it('signing in stays open, so an administrator can come back; signing up does not', async () => {
    expect(await ask('/api/auth/login')).toBeNull();
    expect(await ask('/api/auth/captcha/challenge')).toBeNull();
    expect((await ask('/api/auth/register'))?.status).toBe(503);
    expect((await ask('/api/auth/guest'))?.status).toBe(503);
  });

  it('a failed admin check refuses', async () => {
    isInstanceAdminRequest.mockRejectedValue(new Error('db'));
    expect((await ask('/api/servers'))?.status).toBe(503);
  });
});
