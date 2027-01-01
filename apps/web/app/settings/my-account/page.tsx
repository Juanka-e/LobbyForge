import { cookies } from 'next/headers';
import { getUserById, getUserImages } from '@lobbyforge/db';
import { getSessionSecret } from '@/lib/api-auth';
import { getDb } from '@/lib/db';
import { getActiveSession } from '@/lib/active-session';
import SettingsShell from '@/app/SettingsShell';
import { getTranslator } from '@/lib/i18n/server';
import MyAccountBody from './MyAccountBody';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata() {
  const t = await getTranslator();
  return { title: t('settings.account.metaTitle') };
}

export default async function MyAccountPage() {
  const cookieStore = await cookies();
  const session = await getActiveSession(cookieStore.toString(), getSessionSecret());
  const userId = session?.uid ?? null;

  let user: Awaited<ReturnType<typeof getUserById>> = null;
  let avatarUrl: string | null = null;
  if (userId) {
    // The row carries no images (security-review FILE-001); this is the owner's own.
    const [row, images] = await Promise.all([getUserById(getDb(), userId), getUserImages(getDb(), userId)]);
    user = row;
    avatarUrl = images?.avatarUrl ?? null;
  }

  return (
    <SettingsShell scope="user">
      <MyAccountBody
        user={user}
        avatarUrl={avatarUrl}
        signedIn={Boolean(userId)} />
    </SettingsShell>
  );
}

