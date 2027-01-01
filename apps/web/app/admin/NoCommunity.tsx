import SettingsShell from '@/app/SettingsShell';
import { EmptyState, PageHeader } from '@/components/ui/Page';
import type { AdminSection } from '@/lib/admin-sections';
import { getTranslator } from '@/lib/i18n/server';

/** A community page opened before there is a community (the operator token on a fresh instance). */
export default async function NoCommunity({ titleKey, sections }: { titleKey: string; sections: readonly AdminSection[] }) {
  const t = await getTranslator();
  return (
    <SettingsShell scope="community" sections={sections}>
      <PageHeader title={t(titleKey)} />
      <EmptyState icon="stadia_controller" title={t('adminSettings.common.noServer')} />
    </SettingsShell>
  );
}
