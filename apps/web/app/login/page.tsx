import type { Metadata, Route } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getEffectiveInstanceAccessSettings, getInstanceBootstrapStatus } from '@lobbyforge/db';
import { getDb } from '@/lib/db';
import { getSessionSecret } from '@/lib/api-auth';
import { getActiveSession } from '@/lib/active-session';
import { isOfficialDeployment } from '@/lib/deployment-mode';
import { officialAuthDestination } from '@/lib/hub-routes';
import { isGoogleOAuthConfigured } from '@/lib/oauth-google';
import { getTranslator } from '@/lib/i18n/server';
import { signInReturnPath } from '@/lib/sign-in-return';
import AuthPanel from '@/components/AuthPanel';
import { Notice } from '@/components/ui/Page';
import { FOCUS_RING, buttonClass } from '@/components/ui/styles';
import AuthDivider from './AuthDivider';
import GoogleMark from './_official/GoogleMark';
import LoginForm from './LoginForm';
import { loginErrorKey } from './login-errors';
import OfficialSignInPage from './_official/OfficialSignInPage';
import { rich } from '@/lib/i18n/rich';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  // A self-hosted sign-in keeps the instance's own title (root layout).
  if (!isOfficialDeployment()) return {};
  const t = await getTranslator();
  return { title: t('auth.official.signIn.metaTitle') };
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; mode?: string; desktopLoginState?: string; error?: string; next?: string }>;
}) {
  if (isOfficialDeployment()) {
    // The official hub's own accounts: signed in already → the page they
    // were sent here from (`?next=`), else the hub home.
    const { desktopLoginState, error, next } = await searchParams;
    const returnTo = signInReturnPath(next, null);
    const session = await getActiveSession((await cookies()).toString(), getSessionSecret());
    const destination = officialAuthDestination(Boolean(session?.uid));
    if (destination) redirect((returnTo ?? destination) as Route);
    return <OfficialSignInPage errorCode={error} desktopLoginState={desktopLoginState} nextPath={returnTo ?? undefined} />;
  }

  const setup = await getInstanceBootstrapStatus(getDb());
  if (!setup.bootstrapComplete) redirect('/setup');

  const { invite = '', desktopLoginState, mode, error: errorCode, next } = await searchParams;
  // Where to go once signed in: the page that sent the visitor here
  // (`?next=`, same-origin paths only), else the lobby.
  const nextPath = signInReturnPath(next, '/lobby');
  const cookieStore = await cookies();
  const session = await getActiveSession(cookieStore.toString(), getSessionSecret());
  if (session?.uid) redirect(nextPath as Route);

  const settings = await getEffectiveInstanceAccessSettings(getDb());
  // The first screen a visitor sees, before they have picked a language:
  // the translator follows their browser's Accept-Language.
  const t = await getTranslator();
  // beta-review: the auth routes redirect here with ?error=… but the page
  // never showed it (e.g. a closed-registration Google sign-in looked like
  // a silent no-op).
  const errorKey = loginErrorKey(errorCode);
  const errorMessage = errorKey ? t(errorKey) : null;
  const instanceName =
    setup.instanceName || process.env.LOBBYFORGE_INSTANCE_NAME?.trim() || 'LobbyForge Community';
  const inviteOnly = settings.registrationMode === 'invite_only';
  const googleEnabled = isGoogleOAuthConfigured();
  const closed = settings.registrationMode === 'closed';

  return (
    <AuthPanel
      heading
      name={instanceName}
      logoUrl={setup.instanceLogoUrl}
      locale={t.locale}
      footer={rich(t('auth.login.poweredBy'), {
        brand: (
          <a
            href="https://github.com/Juanka-e/LobbyForge"
            target="_blank"
            rel="noopener noreferrer"
            className={`rounded-sm underline decoration-border-strong underline-offset-2 hover:text-text-secondary ${FOCUS_RING}`}
          >
            LobbyForge
          </a>
        ),
      })}
    >
      {inviteOnly || closed ? (
        <p className="mb-5 text-pretty text-center text-sm leading-6 text-text-secondary">
          {t(closed ? 'auth.login.introClosed' : 'auth.login.introInviteOnly')}
        </p>
      ) : null}

      {errorMessage ? (
        <Notice tone="danger" role="alert" className="mb-5">
          {errorMessage}
        </Notice>
      ) : null}

      {/* Only when configured; the official hub has a page of its own. */}
      {googleEnabled ? (
        <div className="mb-5">
          <a
            href={nextPath === '/lobby' ? '/api/auth/oauth/google' : `/api/auth/oauth/google?redirect=${encodeURIComponent(nextPath)}`}
            className={buttonClass('secondary', 'lg', 'w-full')}
          >
            <GoogleMark />
            {t('auth.login.google')}
          </a>
          <AuthDivider className="mt-5">{t('auth.login.or')}</AuthDivider>
        </div>
      ) : null}

      <LoginForm
        guestEnabled={settings.guestAccessEnabled && !closed}
        registrationMode={settings.registrationMode}
        initialInviteCode={invite}
        initialMode={mode === 'register' ? 'register' : 'login'}
        desktopLoginState={desktopLoginState}
        nextPath={nextPath}
      />
    </AuthPanel>
  );
}
