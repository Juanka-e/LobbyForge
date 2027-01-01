import type { Metadata } from 'next';
import { getInstanceSetupStatus } from '@lobbyforge/db';
import { getDb } from '@/lib/db';
import { isOfficialDeployment } from '@/lib/deployment-mode';
import { getTranslator } from '@/lib/i18n/server';
import JoinClient from './JoinClient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('auth.join.title'), robots: { index: false, follow: false } };
}

/** `/join/{code}` — an invite link. On a self-hosted community, with its logo. */
export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const setup = isOfficialDeployment() ? null : await getInstanceSetupStatus(getDb()).catch(() => null);
  return (
    <JoinClient
      code={code}
      communityName={setup?.instanceName || process.env.LOBBYFORGE_INSTANCE_NAME?.trim() || 'LobbyForge'}
      logoUrl={setup?.instanceLogoUrl ?? null}
    />
  );
}
