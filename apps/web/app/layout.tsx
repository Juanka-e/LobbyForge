import { Suspense, type ReactNode } from 'react';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { Geist } from 'next/font/google';
import { ADMIN_TOKEN_COOKIE, isInstanceAdminAllowed } from '@/lib/admin-auth';
import { isOfficialDeployment } from '@/lib/deployment-mode';
import { MAINTENANCE_SIGN_IN_PATH, PATHNAME_HEADER, readMaintenanceSnapshot } from '@/lib/maintenance-guard';
import { GUEST_COOKIE_NAME } from '@lobbyforge/core';
import { getEffectiveInstanceAccessSettings, getInstanceSetupStatus } from '@lobbyforge/db';
import { getDb } from '@/lib/db';
import 'material-symbols/outlined.css';
import './globals.css';
import GlobalHeader from './GlobalHeader';
import AppearanceRuntime from './AppearanceRuntime';
import SettingsReturnTracker from './SettingsReturnTracker';
import DesktopHandoffListener from '@/components/DesktopHandoffListener';
import { REALTIME_URL_META, getRuntimeRealtimeUrl } from '@/lib/public-endpoints';
import { getRequestI18n, getTranslator } from '@/lib/i18n/server';
import { THEME_COOKIE, themeClassFor } from '@/lib/theme-cookie';
import { I18nProvider } from '@/lib/i18n/client';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist' });

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getEffectiveInstanceAccessSettings(getDb()).catch(() => null);
  const indexing = settings?.seoIndexingEnabled ?? false;
  // Self-host branding: the instance logo doubles as the favicon (data
  // URL icons are valid in modern browsers; GIF logos animate there).
  const logo = await getInstanceSetupStatus(getDb())
    .then((st) => st.instanceLogoUrl)
    .catch(() => null);
  return {
    title: settings?.seoTitle || 'LobbyForge',
    description: settings?.seoDescription || (await getTranslator())('common.meta.description'),
    robots: { index: indexing, follow: indexing },
    ...(logo
      ? { icons: { icon: [{ url: logo, type: 'image/gif' }] } }
      : {}),
  };
}

export const dynamic = 'force-dynamic';

export default async function RootLayout({ children, modal }: { children: ReactNode; modal: ReactNode }) {
  const cookieStore = await cookies();
  const isAdmin = await isInstanceAdminAllowed(
    cookieStore.toString(),
    cookieStore.get(ADMIN_TOKEN_COOKIE)?.value
  );
  const maintenance = isAdmin ? null : await readMaintenanceSnapshot();
  const realtimeUrl = getRuntimeRealtimeUrl();
  // Resolved per request, so the first byte of HTML is already in the
  // right language instead of flashing English and correcting on
  // hydration — and so `<html lang>` describes what is actually on the
  // page, which is what CSS casing and screen readers go by.
  const i18n = await getRequestI18n();
  const t = await getTranslator();
  const official = isOfficialDeployment();
  const themeClass = themeClassFor(cookieStore.get(THEME_COOKIE)?.value);
  // The sign-in page stays open, or an administrator who signed out could not come back.
  const signingIn = (await headers()).get(PATHNAME_HEADER) === MAINTENANCE_SIGN_IN_PATH;
  const content = maintenance?.maintenanceMode && !signingIn ? (
    <section className="mx-auto grid min-h-[70dvh] w-full max-w-md content-center gap-3 px-5 py-10 text-center">
      <h1 className="text-balance text-xl font-semibold text-text-primary">{t('common.maintenance.title')}</h1>
      <p className="whitespace-pre-line text-pretty text-sm leading-6 text-text-secondary">
        {maintenance.maintenanceMessage ?? t('common.maintenance.body')}
      </p>
      {maintenance.maintenanceStartedAt ? (
        <p className="text-[0.8125rem] text-text-muted">
          {t('common.maintenance.startedAt', {
            time: new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(
              maintenance.maintenanceStartedAt
            ),
          })}
        </p>
      ) : null}
      {/* A full load: this layout decides what shows, and a client-side hop would keep it. */}
      <p className="mt-2 text-[0.8125rem]">
        <a href={MAINTENANCE_SIGN_IN_PATH} className="text-text-muted underline underline-offset-4 hover:text-text-primary">
          {t('common.maintenance.adminSignIn')}
        </a>
      </p>
    </section>
  ) : (
    children
  );

  return (
    <html
      lang={i18n.locale}
      dir={i18n.info.dir}
      // Plugins resolve their language from this (see plugin-sdk
      // `detectLocale`); rendering it here means a plugin never has to
      // wait for client code to learn which language to speak.
      data-lf-locale={i18n.locale}
      // Client code that behaves differently on the official hub reads
      // this (e.g. where the settings modal returns to).
      data-lf-deployment={official ? 'official' : 'self-host'}
      className={`${geist.variable} ${themeClass}`}
    >
      {/* Resolved at REQUEST time so one published image works for any
          deployment (the browser client reads this before connecting). */}
      {realtimeUrl ? <meta name={REALTIME_URL_META} content={realtimeUrl} /> : null}
      <body className="bg-background text-text-primary font-body-md antialiased min-h-screen flex flex-col">
        <I18nProvider
          locale={i18n.locale}
          dir={i18n.info.dir}
          messages={i18n.messages}
          englishPlurals={i18n.englishPlurals}
          locales={i18n.locales}
          choice={i18n.choice}
        >
          <AppearanceRuntime signedIn={cookieStore.has(GUEST_COOKIE_NAME)} serverTheme={themeClass} />
          <GlobalHeader official={official} showHealth={isAdmin} />
          <Suspense fallback={null}>
            <SettingsReturnTracker />
          </Suspense>
          <DesktopHandoffListener />
          <main className="flex-1">{content}</main>
          {maintenance?.maintenanceMode ? null : modal}
        </I18nProvider>
      </body>
    </html>
  );
}
