'use client';

import { useEffect, useState } from 'react';
import SettingsShell from '@/app/SettingsShell';
import { SegmentedControl, SwitchRow } from '@/components/ui/Controls';
import { Hint, Notice, PageHeader, Row, Rows, Section } from '@/components/ui/Page';
import { Button } from '@/components/ui/Button';
import { linkClass } from '@/components/ui/styles';
import {
  applyAccessibility,
  CONTRAST_QUERY,
  DEFAULT_ACCESSIBILITY,
  loadAccessibility,
  MOTION_QUERY,
  storeAccessibility,
  systemWants,
  type AccessibilityPrefs,
} from '@/lib/accessibility-prefs';
import { useT } from '@/lib/i18n/client';
import { rich } from '@/lib/i18n/rich';

/**
 * User Settings → Accessibility. Preferences of this browser
 * (lib/accessibility-prefs.ts); each one applies and is kept as soon as it
 * is chosen — somebody who needs larger text should not have to find a
 * Save button in small text first.
 */
export default function AccessibilityPage() {
  const t = useT();
  const [prefs, setPrefs] = useState<AccessibilityPrefs>(DEFAULT_ACCESSIBILITY);
  const [system, setSystem] = useState({ motion: false, contrast: false });
  const [storeFailed, setStoreFailed] = useState(false);

  useEffect(() => {
    setPrefs(loadAccessibility());
    setSystem({ motion: systemWants(MOTION_QUERY), contrast: systemWants(CONTRAST_QUERY) });
  }, []);

  function change(next: AccessibilityPrefs) {
    setPrefs(next);
    applyAccessibility(next);
    setStoreFailed(!storeAccessibility(next));
  }
  const patch = (part: Partial<AccessibilityPrefs>) => change({ ...prefs, ...part });
  const isDefault = JSON.stringify(prefs) === JSON.stringify(DEFAULT_ACCESSIBILITY);

  return (
    <SettingsShell scope="user">
      <PageHeader
        title={t('settings.nav.user.accessibility')}
        description={t('settings.accessibility.description')}
        actions={
          isDefault ? null : (
            <Button variant="ghost" size="sm" onClick={() => change(DEFAULT_ACCESSIBILITY)}>
              {t('settings.footer.defaults')}
            </Button>
          )
        }
      />
      {storeFailed ? (
        <Notice tone="warning" className="mb-6">
          {t('settings.accessibility.storeFailed')}
        </Notice>
      ) : null}

      <Section title={t('settings.accessibility.contrast.title')}>
        <Rows>
          <SwitchRow
            label={t('settings.accessibility.contrast.largeText')}
            hint={t('settings.accessibility.contrast.largeTextHint')}
            checked={prefs.largeText}
            onChange={(largeText) => patch({ largeText })}
          />
          <Row
            stack
            label={t('settings.accessibility.contrast.high')}
            hint={t(system.contrast ? 'settings.accessibility.contrast.systemOn' : 'settings.accessibility.contrast.systemOff')}
            control={
              <SegmentedControl
                label={t('settings.accessibility.contrast.high')}
                value={prefs.highContrast}
                options={[
                  { value: 'auto', label: t('settings.accessibility.option.auto') },
                  { value: 'on', label: t('settings.accessibility.option.on') },
                  { value: 'off', label: t('settings.accessibility.option.off') },
                ]}
                onChange={(highContrast) => patch({ highContrast })}
              />
            }
          />
        </Rows>
      </Section>

      <Section title={t('settings.accessibility.motion.title')}>
        <Rows>
          <Row
            stack
            label={t('settings.accessibility.motion.reduced')}
            hint={t(system.motion ? 'settings.accessibility.motion.systemOn' : 'settings.accessibility.motion.systemOff')}
            control={
              <SegmentedControl
                label={t('settings.accessibility.motion.reduced')}
                value={prefs.reducedMotion}
                options={[
                  { value: 'auto', label: t('settings.accessibility.option.auto') },
                  { value: 'on', label: t('settings.accessibility.option.on') },
                ]}
                onChange={(reducedMotion) => patch({ reducedMotion })}
              />
            }
          />
        </Rows>
      </Section>

      <Section title={t('settings.accessibility.keyboard.title')}>
        <Rows>
          <SwitchRow
            label={t('settings.accessibility.keyboard.focusRing')}
            hint={t('settings.accessibility.keyboard.focusRingHint')}
            checked={prefs.alwaysShowFocus}
            onChange={(alwaysShowFocus) => patch({ alwaysShowFocus })}
          />
        </Rows>
        <Hint className="mt-5">
          {rich(t('settings.accessibility.note.standard'), {
            standard: (
              <a className={linkClass} href="https://www.w3.org/WAI/standards-guidelines/wcag/" target="_blank" rel="noreferrer">
                WCAG 2.2 AA
              </a>
            ),
          })}{' '}
          {t('settings.accessibility.note.issue')}
        </Hint>
      </Section>
    </SettingsShell>
  );
}
