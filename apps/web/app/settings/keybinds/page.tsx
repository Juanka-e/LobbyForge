'use client';

import { useEffect, useMemo, useState } from 'react';
import SettingsShell from '@/app/SettingsShell';
import SettingsStickyFooter from '@/app/settings/SettingsStickyFooter';
import { useUserSettings } from '@/app/settings/useUserSettings';
import { Button } from '@/components/ui/Button';
import { Hint, PageHeader, Row, Rows, Section } from '@/components/ui/Page';
import { FOCUS_RING } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import {
  conflictingKeybinds,
  DEFAULT_KEYBIND_PREFERENCES,
  mergeKeybindPreferences,
  type KeybindAction,
} from '@/lib/keybind-preferences';

// Action names are message keys, resolved where they render. The key
// captions themselves (Space, M, F13) are key names and stay as they are.
const ACTIONS: { key: KeybindAction; labelKey: string; descriptionKey: string }[] = [
  { key: 'pushToTalk', labelKey: 'settings.keybinds.pushToTalk', descriptionKey: 'settings.keybinds.pushToTalkHint' },
  { key: 'toggleMute', labelKey: 'settings.keybinds.toggleMute', descriptionKey: 'settings.keybinds.toggleMuteHint' },
  { key: 'toggleDeafen', labelKey: 'settings.keybinds.toggleDeafen', descriptionKey: 'settings.keybinds.toggleDeafenHint' },
  { key: 'toggleCamera', labelKey: 'settings.keybinds.toggleCamera', descriptionKey: 'settings.keybinds.toggleCameraHint' },
  { key: 'toggleScreenShare', labelKey: 'settings.keybinds.toggleScreenShare', descriptionKey: 'settings.keybinds.toggleScreenShareHint' },
];

const MODIFIER_CODES = /^(Control|Shift|Alt|Meta)(Left|Right)$/;

function eventLabel(event: KeyboardEvent): string {
  if (event.code === 'Space') return 'Space';
  if (event.key.length === 1) return event.key.toUpperCase();
  return event.key || event.code;
}

export default function KeybindSettingsPage() {
  const t = useT();
  const settings = useUserSettings('keybinds', mergeKeybindPreferences);
  const { value: prefs, setValue } = settings;
  const [capturing, setCapturing] = useState<KeybindAction | null>(null);
  const conflicts = useMemo(() => conflictingKeybinds(prefs), [prefs]);
  const isDefault = JSON.stringify(prefs) === JSON.stringify(DEFAULT_KEYBIND_PREFERENCES);

  useEffect(() => {
    if (!capturing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Waiting for a key: nothing else may act on it, the frame's Escape included.
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setCapturing(null);
        return;
      }
      // Shortcuts are single keys; a lone modifier would fire on every Ctrl+C.
      if (MODIFIER_CODES.test(event.code)) return;
      setValue((current) => ({ ...current, [capturing]: { code: event.code, label: eventLabel(event) } }));
      setCapturing(null);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [capturing, setValue]);

  return (
    <SettingsShell scope="user">
      <PageHeader
        title={t('settings.nav.user.keybinds')}
        description={t('settings.keybinds.description')}
        actions={
          isDefault || !settings.ready ? null : (
            <Button variant="ghost" size="sm" onClick={() => setValue(DEFAULT_KEYBIND_PREFERENCES)}>
              {t('settings.footer.defaults')}
            </Button>
          )
        }
      />

      <Section title={t('settings.keybinds.voiceControls')}>
        <Rows>
          {ACTIONS.map((action) => {
            const waiting = capturing === action.key;
            return (
              <Row
                key={action.key}
                label={t(action.labelKey)}
                hint={t(action.descriptionKey)}
                control={
                  <button
                    type="button"
                    disabled={!settings.ready}
                    onClick={() => setCapturing(waiting ? null : action.key)}
                    onBlur={() => setCapturing((current) => (current === action.key ? null : current))}
                    aria-label={t('settings.keybinds.change', {
                      action: t(action.labelKey),
                      key: waiting ? t('settings.keybinds.pressKey') : prefs[action.key].label,
                    })}
                    className={`h-9 min-w-28 rounded-lg border px-3 text-sm font-medium transition-colors duration-150 disabled:opacity-60 ${
                      waiting
                        ? 'border-primary bg-primary/10 text-text-primary'
                        : 'border-border-strong bg-surface-container text-text-primary hover:bg-surface-container-high'
                    } ${FOCUS_RING}`}
                  >
                    {waiting ? t('settings.keybinds.pressKey') : prefs[action.key].label}
                  </button>
                }
              >
                {conflicts.has(action.key) ? (
                  <p role="status" className="mt-1.5 flex items-center gap-1.5 text-[0.8125rem] leading-5 text-danger">
                    <span className="material-symbols-outlined text-[16px]" aria-hidden>
                      error
                    </span>
                    {t('settings.keybinds.conflict')}
                  </p>
                ) : null}
              </Row>
            );
          })}
        </Rows>
        <Hint className="mt-5">{t('settings.keybinds.note')}</Hint>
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
