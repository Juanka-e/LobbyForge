'use client';

import { useEffect, useState } from 'react';
import SettingsShell from '@/app/SettingsShell';
import SettingsStickyFooter from '@/app/settings/SettingsStickyFooter';
import { useUserSettings } from '@/app/settings/useUserSettings';
import { Button } from '@/components/ui/Button';
import { RadioList, Select, SwitchRow } from '@/components/ui/Controls';
import { Notice, PageHeader, Row, Rows, Section } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import {
  parseNotificationPrefs,
  playNotificationSound,
  type NotificationLevel,
  type NotificationPrefs,
  type NotificationSound,
} from '@/lib/notification-prefs';

/** What this browser lets us do; `unsupported` has no Notification API (iOS outside a home-screen app). */
type BrowserPermission = 'granted' | 'denied' | 'default' | 'unsupported';

function readPermission(): BrowserPermission {
  return 'Notification' in window ? window.Notification.permission : 'unsupported';
}

export default function NotificationsSettingsPage() {
  const t = useT();
  const settings = useUserSettings('notifications', parseNotificationPrefs);
  const { value: prefs, ready } = settings;
  // Null until mounted: the server cannot know, so it must not guess.
  const [permission, setPermission] = useState<BrowserPermission | null>(null);
  const patch = (part: Partial<NotificationPrefs>) => settings.setValue((current) => ({ ...current, ...part }));
  const silent = prefs.level === 'nothing';

  useEffect(() => setPermission(readPermission()), []);

  async function askPermission(): Promise<void> {
    if (readPermission() !== 'default') return;
    try {
      await window.Notification.requestPermission();
    } catch {
      // The row below says what the browser decided.
    }
    setPermission(readPermission());
  }

  function tryIt() {
    playNotificationSound(prefs.sound);
    if (readPermission() !== 'granted' || !prefs.desktopEnabled) return;
    try {
      new window.Notification('LobbyForge', { body: t('settings.notifications.test.body'), silent: true, tag: 'lf-test' });
    } catch {
      // Some phones only allow notifications from a service worker.
    }
  }

  return (
    <SettingsShell scope="user">
      <PageHeader
        title={t('settings.nav.user.notifications')}
        description={t('settings.notifications.description')}
        actions={
          <Button size="sm" icon="notifications_active" onClick={tryIt} disabled={!ready}>
            {t('settings.notifications.test.action')}
          </Button>
        }
      />

      <Section title={t('settings.notifications.level.title')}>
        <RadioList<NotificationLevel>
          label={t('settings.notifications.level.title')}
          value={prefs.level}
          disabled={!ready}
          onChange={(level) => patch({ level })}
          options={[
            { value: 'all', label: t('settings.notifications.level.all'), hint: t('settings.notifications.level.allHint') },
            { value: 'mentions', label: t('settings.notifications.level.mentions'), hint: t('settings.notifications.level.mentionsHint') },
            { value: 'nothing', label: t('settings.notifications.level.nothing'), hint: t('settings.notifications.level.nothingHint') },
          ]}
        />
      </Section>

      <Section title={t('settings.notifications.desktop.title')}>
        {permission === 'denied' ? (
          <Notice tone="warning" className="mb-2">
            {t('settings.notifications.permission.deniedHelp')}
          </Notice>
        ) : permission === 'unsupported' ? (
          <Notice className="mb-2">{t('settings.notifications.permission.noSupport')}</Notice>
        ) : permission === 'default' && prefs.desktopEnabled && ready ? (
          <Notice tone="info" className="mb-2">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <span>{t('settings.notifications.permission.ask')}</span>
              <Button size="sm" variant="primary" onClick={() => void askPermission()}>
                {t('settings.notifications.permission.request')}
              </Button>
            </div>
          </Notice>
        ) : null}
        <Rows>
          <SwitchRow
            label={t('settings.notifications.desktop.enable')}
            hint={t('settings.notifications.desktop.enableHint')}
            checked={prefs.desktopEnabled && !silent}
            disabled={!ready || silent}
            onChange={(desktopEnabled) => {
              patch({ desktopEnabled });
              if (desktopEnabled) void askPermission();
            }}
          />
          <SwitchRow
            label={t('settings.notifications.desktop.preview')}
            hint={t('settings.notifications.desktop.previewHint')}
            checked={prefs.showPreview}
            disabled={!ready || silent || !prefs.desktopEnabled}
            onChange={(showPreview) => patch({ showPreview })}
          />
          <SwitchRow
            label={t('settings.notifications.indicators.suppress')}
            hint={t('settings.notifications.indicators.suppressHint')}
            checked={prefs.suppressWhileInVoice}
            disabled={!ready || silent || !prefs.desktopEnabled}
            onChange={(suppressWhileInVoice) => patch({ suppressWhileInVoice })}
          />
          <Row
            label={t('settings.notifications.sound.title')}
            hint={t('settings.notifications.sound.hint')}
            labelFor="notification-sound"
            control={
              <Select
                id="notification-sound"
                value={prefs.sound}
                disabled={!ready || silent || !prefs.desktopEnabled}
                onChange={(event) => {
                  const sound = event.target.value as NotificationSound;
                  patch({ sound });
                  playNotificationSound(sound);
                }}
                className="w-44"
              >
                <option value="default">{t('settings.notifications.sound.default')}</option>
                <option value="subtle">{t('settings.notifications.sound.subtle')}</option>
                <option value="none">{t('settings.notifications.sound.none')}</option>
              </Select>
            }
          />
        </Rows>
      </Section>

      <Section title={t('settings.notifications.indicators.title')}>
        <Rows>
          <SwitchRow
            label={t('settings.notifications.indicators.unread')}
            hint={t('settings.notifications.indicators.unreadHint')}
            checked={prefs.unreadBadge}
            disabled={!ready}
            onChange={(unreadBadge) => patch({ unreadBadge })}
          />
        </Rows>
      </Section>

      <SettingsStickyFooter
        status={settings.status}
        dirty={settings.dirty}
        busy={settings.busy}
        onSave={() => void settings.save()}
        onDiscard={settings.discard}
      />
    </SettingsShell>
  );
}
