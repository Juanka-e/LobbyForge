'use client';

import Link from 'next/link';
import type { Route } from 'next';
import { useMemo, useState } from 'react';
import SettingsStickyFooter, { type SettingsStatus } from '@/app/settings/SettingsStickyFooter';
import { Field, RadioList, SwitchRow, TextArea, TextInput } from '@/components/ui/Controls';
import { Row, Rows, Section } from '@/components/ui/Page';
import { buttonClass } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';

type RegistrationMode = 'open' | 'invite_only' | 'closed';

type Settings = {
  registrationMode: RegistrationMode;
  guestAccessEnabled: boolean;
  seoIndexingEnabled: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
};

const READY: SettingsStatus = { key: 'settings.footer.ready' };

/** Message keys, resolved with `t` where the option renders. */
const REGISTRATION_OPTIONS: Array<{
  value: RegistrationMode;
  titleKey: string;
  descriptionKey: string;
}> = [
  {
    value: 'open',
    titleKey: 'adminSettings.auth.mode.openTitle',
    descriptionKey: 'adminSettings.auth.mode.openDescription',
  },
  {
    value: 'invite_only',
    titleKey: 'adminSettings.auth.mode.inviteOnlyTitle',
    descriptionKey: 'adminSettings.auth.mode.inviteOnlyDescription',
  },
  {
    value: 'closed',
    titleKey: 'adminSettings.auth.mode.closedTitle',
    descriptionKey: 'adminSettings.auth.mode.closedDescription',
  },
];

export default function InstanceAccessForm({
  initial,
  serverId,
}: {
  initial: Settings;
  serverId: string | null;
}) {
  const t = useT();
  const [settings, setSettings] = useState(initial);
  const [savedSettings, setSavedSettings] = useState(initial);
  const [status, setStatus] = useState<SettingsStatus>(READY);
  const [saving, setSaving] = useState(false);

  const dirty = useMemo(
    () => JSON.stringify(normalize(settings)) !== JSON.stringify(normalize(savedSettings)),
    [savedSettings, settings]
  );

  function update(patch: Partial<Settings>) {
    setSettings((current) => ({ ...current, ...patch }));
    setStatus(READY);
  }

  async function save() {
    setSaving(true);
    try {
      const response = await fetch('/api/admin/instance-settings', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(normalize(settings)),
      });
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as { settings: Settings };
      const next = normalize(body.settings);
      setSettings(next);
      setSavedSettings(next);
      setStatus({ key: 'settings.footer.saved' });
    } catch {
      setStatus({ key: 'adminSettings.auth.saveFailed', tone: 'danger' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Section title={t('adminSettings.auth.accessMode.title')}>
        <RadioList
          label={t('adminSettings.auth.accessMode.title')}
          value={settings.registrationMode}
          options={REGISTRATION_OPTIONS.map((option) => ({
            value: option.value,
            label: t(option.titleKey),
            hint: t(option.descriptionKey),
          }))}
          onChange={(registrationMode) =>
            update(registrationMode === 'closed' ? { registrationMode, guestAccessEnabled: false } : { registrationMode })
          }
        />
        <Rows className="mt-3 border-t border-border-subtle">
          <SwitchRow
            checked={settings.guestAccessEnabled && settings.registrationMode !== 'closed'}
            disabled={settings.registrationMode === 'closed'}
            label={t('adminSettings.auth.guest.label')}
            hint={t('adminSettings.auth.guest.description')}
            onChange={(guestAccessEnabled) => update({ guestAccessEnabled })}
          />
          {serverId ? (
            <Row
              label={t('adminSettings.auth.identity.title')}
              hint={t('adminSettings.auth.identity.description')}
              control={
                <Link href={`/servers/${encodeURIComponent(serverId)}?tab=access` as Route} className={buttonClass('secondary', 'md')}>
                  {t('adminSettings.auth.identity.open')}
                </Link>
              }
            />
          ) : null}
        </Rows>
      </Section>

      <Section title={t('adminSettings.auth.search.title')} description={t('adminSettings.auth.search.description')}>
        <SwitchRow
          checked={settings.seoIndexingEnabled}
          label={t('adminSettings.auth.indexing.label')}
          hint={t('adminSettings.auth.indexing.description')}
          onChange={(seoIndexingEnabled) => update({ seoIndexingEnabled })}
        />
        <div className="mt-3 grid max-w-2xl gap-4">
          <Field label={t('adminSettings.auth.seoTitle')} trailing={`${settings.seoTitle?.length ?? 0}/70`}>
            {(ids) => (
              <TextInput {...ids} value={settings.seoTitle ?? ''} maxLength={70} onChange={(event) => update({ seoTitle: event.target.value || null })} />
            )}
          </Field>
          <Field label={t('adminSettings.auth.seoDescription')} trailing={`${settings.seoDescription?.length ?? 0}/160`}>
            {(ids) => (
              <TextArea
                {...ids}
                value={settings.seoDescription ?? ''}
                maxLength={160}
                rows={3}
                onChange={(event) => update({ seoDescription: event.target.value || null })}
              />
            )}
          </Field>
        </div>
      </Section>

      <SettingsStickyFooter
        status={status}
        dirty={dirty}
        busy={saving}
        onSave={() => void save()}
        onDiscard={() => {
          setSettings(savedSettings);
          setStatus(READY);
        }}
      />
    </>
  );
}

function normalize(settings: Settings): Settings {
  return {
    registrationMode: settings.registrationMode,
    guestAccessEnabled: settings.registrationMode === 'closed' ? false : settings.guestAccessEnabled,
    seoIndexingEnabled: settings.seoIndexingEnabled,
    seoTitle: trimToNull(settings.seoTitle),
    seoDescription: trimToNull(settings.seoDescription),
  };
}

function trimToNull(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}
