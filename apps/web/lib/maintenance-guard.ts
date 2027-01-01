import { NextResponse } from 'next/server';

const MAINTENANCE_EXEMPT_PREFIXES = [
  '/api/admin',
  '/api/health',
  '/api/doctor',
  '/api/test',
  // Signing in stays open: an administrator who signed out, or lost the
  // session, must be able to come back and turn maintenance off. A member
  // who signs in still gets the notice and the 503s.
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/captcha',
] as const;

/** The page that stays open beside them (app/layout.tsx shows the notice everywhere else). */
export const MAINTENANCE_SIGN_IN_PATH = '/login';
/** Set by proxy.ts on every page request: a layout cannot see the address it renders for. */
export const PATHNAME_HEADER = 'x-lf-pathname';

export interface MaintenanceSnapshot {
  maintenanceMode: boolean;
  maintenanceMessage: string | null;
  maintenanceStartedAt: Date | null;
}

export function isMaintenanceExemptPath(pathname: string): boolean {
  return MAINTENANCE_EXEMPT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export async function readMaintenanceSnapshot(): Promise<MaintenanceSnapshot | null> {
  try {
    const [{ getEffectiveInstanceMaintenance }, { getDb }] = await Promise.all([
      import('@lobbyforge/db'),
      import('@/lib/db'),
    ]);
    const maintenance = await getEffectiveInstanceMaintenance(getDb());
    return {
      maintenanceMode: maintenance.maintenanceMode,
      maintenanceMessage: maintenance.maintenanceMessage,
      maintenanceStartedAt: maintenance.maintenanceStartedAt,
    };
  } catch {
    return null;
  }
}

async function isAdministrator(req: Request): Promise<boolean> {
  try {
    const { isInstanceAdminRequest } = await import('@/lib/admin-auth');
    return await isInstanceAdminRequest(req);
  } catch {
    return false;
  }
}

export async function maintenanceResponseForRequest(req: Request): Promise<NextResponse | null> {
  const pathname = new URL(req.url).pathname;
  if (isMaintenanceExemptPath(pathname)) return null;

  const maintenance = await readMaintenanceSnapshot();
  if (!maintenance?.maintenanceMode) return null;
  // The pages let an administrator in; without this every request they make failed.
  if (await isAdministrator(req)) return null;

  return NextResponse.json(
    {
      error: 'Maintenance mode',
      message: maintenance.maintenanceMessage ?? 'LobbyForge is temporarily in maintenance mode.',
      startedAt: maintenance.maintenanceStartedAt?.toISOString() ?? null,
    },
    {
      status: 503,
      headers: {
        'Cache-Control': 'no-store',
        'Retry-After': '60',
      },
    }
  );
}
