import type { Metadata } from 'next';
import { getEffectiveInstanceAccessSettings, getInstanceBootstrapStatus } from '@lobbyforge/db';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { getDb } from '@/lib/db';
import { getDiscovery, readCatalogue } from '@/lib/i18n/catalogue';
import { getTranslator } from '@/lib/i18n/server';
import SettingsShell from '@/app/SettingsShell';
import { PageHeader } from '@/components/ui/Page';
import BotProtectionCard from './BotProtectionCard';
import InstanceAccessForm from './InstanceAccessForm';
import type { PrivacyNoticeSet } from './PrivacyNoticeDialog';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('authentication', 'adminSettings.auth.metaTitle');
}

/**
 * The bot-protection privacy-notice paragraphs in every language that has
 * them translated — not only the admin's own: the paragraph goes into a
 * notice the community's visitors read. Each comes from that language's
 * own catalogue, so a new language brings its paragraphs with it.
 */
function privacyNotices(): PrivacyNoticeSet[] {
  return getDiscovery().locales.flatMap((locale) => {
    try {
      const { messages } = readCatalogue(locale.code);
      const altcha = messages['captcha.privacyNotice.altcha']?.trim();
      const turnstile = messages['captcha.privacyNotice.turnstile']?.trim();
      const recaptcha = messages['captcha.privacyNotice.recaptcha']?.trim();
      return altcha && turnstile && recaptcha ? [{ code: locale.code, name: locale.name, altcha, turnstile, recaptcha }] : [];
    } catch {
      return [];
    }
  });
}

export default async function AuthenticationSettingsPage() {
  const access = await requireAdminSection('authentication');
  const t = await getTranslator();
  const [settings, bootstrap] = await Promise.all([
    getEffectiveInstanceAccessSettings(getDb()),
    getInstanceBootstrapStatus(getDb()),
  ]);
  return (
    <SettingsShell scope="community" sections={access.sections}>
      <PageHeader title={t('adminSettings.auth.title')} description={t('adminSettings.auth.subtitle')} />
      <InstanceAccessForm
        initial={{
          registrationMode: settings.registrationMode,
          guestAccessEnabled: settings.guestAccessEnabled,
          seoIndexingEnabled: settings.seoIndexingEnabled,
          seoTitle: settings.seoTitle,
          seoDescription: settings.seoDescription,
        }}
        serverId={bootstrap.firstServerId}
      />
      {/* Saves on its own, through its own API. */}
      <BotProtectionCard notices={privacyNotices()} />
    </SettingsShell>
  );
}
