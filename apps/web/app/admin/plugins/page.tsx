import type { Metadata } from 'next';
import { listCardPackSummaries } from '@lobbyforge/db';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { getDb } from '@/lib/db';
import SettingsShell from '@/app/SettingsShell';
import PluginsClient, { type CardPackView } from './PluginsClient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('plugins', 'admin.plugins.metaTitle');
}

/** Word packs are instance-wide: `/api/admin/card-packs` is instance-admin only, so is this page. */
export default async function PluginsSettingsPage() {
  const access = await requireAdminSection('plugins');

  const packs = await load().catch(() => null);

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <PluginsClient initialPacks={packs ?? []} loadFailed={packs === null} />
    </SettingsShell>
  );
}

/** Summaries only: cards load per opened pack via /api/admin/card-packs?packId=… (V4-011). */
async function load(): Promise<CardPackView[]> {
  return (await listCardPackSummaries(getDb(), 'hushle')).map((pack) => ({
    id: pack.id,
    pluginId: pack.pluginId,
    slug: pack.slug,
    name: pack.name,
    language: pack.language,
    description: pack.description,
    isBuiltIn: pack.isBuiltIn,
    cardCount: pack.cardCount,
  }));
}
