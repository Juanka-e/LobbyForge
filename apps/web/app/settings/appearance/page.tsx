'use client';

import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import SettingsShell from '@/app/SettingsShell';
import { Button } from '@/components/ui/Button';
import { RadioList, RadioMark, SegmentedControl, SwitchRow } from '@/components/ui/Controls';
import { Hint, Notice, PageHeader, Row, Rows, Section } from '@/components/ui/Page';
import { FOCUS_RING, inputClass } from '@/components/ui/styles';
import { deriveAccent } from '@/lib/accent';
import {
  applyAppearanceExtra,
  applyAppearanceTheme,
  coerceTheme,
  DEFAULT_APPEARANCE,
  loadAppearance,
  normalizeHex,
  rememberTheme,
  storeAppearance,
  type AppearanceExtra,
  type Density,
  type ThemeChoice,
} from '@/lib/appearance';
import { useLocaleOptions, useT } from '@/lib/i18n/client';
import { currentPagePath, signInHref } from '@/lib/sign-in-return';
import { AppearancePreview, ThemeThumb } from './AppearancePreview';
import { saveLanguageChoice } from './language-choice';

/**
 * User Settings → Appearance. Every choice applies to the whole app and is
 * kept the moment it is made: the theme and the language on the account,
 * the rest in this browser (lib/appearance.ts).
 */
const THEMES: ThemeChoice[] = ['dark', 'dim', 'light', 'system'];

const ACCENT_PRESETS: { value: string; labelKey: string }[] = [
  { value: '#8FB8FF', labelKey: 'settings.appearance.accent.iceBlue' },
  { value: '#BCC7DA', labelKey: 'settings.appearance.accent.steel' },
  { value: '#DEB063', labelKey: 'settings.appearance.accent.softAmber' },
  { value: '#7CCFA6', labelKey: 'settings.appearance.accent.sage' },
  { value: '#E98282', labelKey: 'settings.appearance.accent.coral' },
];

export default function AppearanceSettingsPage() {
  const t = useT();
  const router = useRouter();
  const localeOptions = useLocaleOptions();
  const [theme, setTheme] = useState<ThemeChoice | null>(null);
  const [extra, setExtra] = useState<AppearanceExtra>(DEFAULT_APPEARANCE);
  const [accentDraft, setAccentDraft] = useState(DEFAULT_APPEARANCE.accent.slice(1));
  const [error, setError] = useState<string | null>(null);
  const [languageBusy, setLanguageBusy] = useState(false);
  const themeRequest = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const stored = loadAppearance();
    setExtra(stored);
    setAccentDraft(stored.accent.slice(1));
    void (async () => {
      try {
        const response = await fetch('/api/settings/me', { credentials: 'same-origin', cache: 'no-store' });
        if (cancelled) return;
        // Signed out: sign in and come back here. Settings never mint a
        // guest (bot protection would refuse one; docs/CAPTCHA.md §6).
        if (response.status === 401) {
          router.replace(signInHref(currentPagePath()) as Route);
          return;
        }
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as { settings: { theme: string } };
        if (!cancelled) setTheme(coerceTheme(data.settings.theme));
      } catch {
        if (!cancelled) setError('settings.footer.loadFailed');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function pickTheme(next: ThemeChoice) {
    const previous = theme;
    if (next === previous) return;
    const request = ++themeRequest.current;
    setTheme(next);
    applyAppearanceTheme(next);
    setError(null);
    try {
      const response = await fetch('/api/settings/me', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: next }),
      });
      if (!response.ok) throw new Error(String(response.status));
      rememberTheme(next);
    } catch {
      // A later pick is on its way: it decides what shows.
      if (request !== themeRequest.current) return;
      setTheme(previous);
      applyAppearanceTheme(previous ?? 'dark');
      setError('settings.appearance.theme.saveFailed');
    }
  }

  function patchExtra(part: Partial<AppearanceExtra>) {
    const next = { ...extra, ...part };
    setExtra(next);
    applyAppearanceExtra(next);
    setError(storeAppearance(next) ? null : 'settings.appearance.storeFailed');
  }

  function pickAccent(value: string) {
    const accent = normalizeHex(value);
    setAccentDraft(accent.slice(1));
    patchExtra({ accent });
  }

  /**
   * Changing the language saves it on the account and in this browser's
   * cookie (see `saveLanguageChoice`), then reloads: the page is
   * translated during the SERVER render. Re-rendering on the client alone
   * would leave every server-rendered string in the old language until
   * the next navigation.
   */
  async function pickLanguage(choice: string) {
    if (choice === localeOptions.choice || languageBusy) return;
    setLanguageBusy(true);
    setError(null);
    const saved = await saveLanguageChoice(choice, {
      fetch: (url, init) => fetch(url, init),
      writeCookie: (cookie) => {
        document.cookie = cookie;
      },
    });
    if (!saved) {
      setLanguageBusy(false);
      setError('settings.language.saveFailed');
      return;
    }
    window.location.reload();
  }

  const isDefault = JSON.stringify(extra) === JSON.stringify(DEFAULT_APPEARANCE);

  return (
    <SettingsShell scope="user">
      <PageHeader title={t('settings.nav.user.appearance')} description={t('settings.appearance.description')} />
      {error ? (
        <Notice tone="danger" className="mb-6">
          {t(error)}
        </Notice>
      ) : null}
      <div className="mb-9">
        <AppearancePreview extra={extra} />
      </div>

      <Section title={t('settings.appearance.theme.title')}>
        <div role="group" aria-label={t('settings.appearance.theme.title')} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {THEMES.map((value) => {
            const selected = theme === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                disabled={theme === null}
                onClick={() => void pickTheme(value)}
                className={`rounded-xl border p-2 text-left transition-colors duration-150 ${
                  selected ? 'border-primary bg-primary/10' : 'border-border-subtle hover:border-border-strong'
                } ${FOCUS_RING}`}
              >
                <ThemeThumb theme={value} accent={extra.accent} />
                <span className="mt-2 flex items-center justify-between gap-2 px-1 pb-0.5 text-sm font-medium text-text-primary">
                  {t(`settings.appearance.theme.${value}`)}
                  <RadioMark selected={selected} />
                </span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title={t('settings.appearance.accent.title')} description={t('settings.appearance.accent.contrastNote')}>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <div role="group" aria-label={t('settings.appearance.accent.title')} className="flex flex-wrap gap-2.5">
            {ACCENT_PRESETS.map((preset) => {
              const selected = preset.value === extra.accent;
              return (
                <button
                  key={preset.value}
                  type="button"
                  aria-label={t(preset.labelKey)}
                  title={t(preset.labelKey)}
                  aria-pressed={selected}
                  onClick={() => pickAccent(preset.value)}
                  className={`grid size-9 place-items-center rounded-full ${
                    selected ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : ''
                  } ${FOCUS_RING}`}
                  style={{ backgroundColor: preset.value, color: deriveAccent(preset.value, 'dark').onAccent }}
                >
                  {selected ? (
                    <span className="material-symbols-outlined text-[20px]" aria-hidden>
                      check
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="relative w-32">
            <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-text-muted">
              #
            </span>
            <input
              type="text"
              aria-label={t('settings.appearance.accent.custom')}
              value={accentDraft}
              spellCheck={false}
              autoComplete="off"
              maxLength={6}
              onChange={(event) => {
                const next = event.target.value.replace(/[^0-9a-f]/gi, '').slice(0, 6).toUpperCase();
                setAccentDraft(next);
                if (next.length === 6) patchExtra({ accent: `#${next}` });
              }}
              // Half a colour is not one: back to what is applied.
              onBlur={() => setAccentDraft(extra.accent.slice(1))}
              className={`${inputClass} pl-7 font-mono uppercase`}
            />
          </div>
        </div>
      </Section>

      <Section
        title={t('settings.appearance.chat.title')}
        actions={
          isDefault ? null : (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                patchExtra(DEFAULT_APPEARANCE);
                setAccentDraft(DEFAULT_APPEARANCE.accent.slice(1));
              }}
            >
              {t('settings.footer.defaults')}
            </Button>
          )
        }
      >
        <Rows>
          <Row
            stack
            label={t('settings.appearance.density.title')}
            hint={t('settings.appearance.density.hint')}
            control={
              <SegmentedControl<Density>
                label={t('settings.appearance.density.title')}
                value={extra.density}
                options={[
                  { value: 'comfortable', label: t('settings.appearance.density.comfortable') },
                  { value: 'compact', label: t('settings.appearance.density.compact') },
                ]}
                onChange={(density) => patchExtra({ density })}
              />
            }
          />
          <SwitchRow
            label={t('settings.appearance.chat.compactSpacing')}
            hint={t('settings.appearance.chat.compactSpacingHint')}
            checked={extra.compactMessageSpacing}
            onChange={(compactMessageSpacing) => patchExtra({ compactMessageSpacing })}
          />
          <SwitchRow
            label={t('settings.appearance.chat.avatars')}
            hint={t('settings.appearance.chat.avatarsHint')}
            checked={extra.showAvatarsInChat}
            onChange={(showAvatarsInChat) => patchExtra({ showAvatarsInChat })}
          />
          <SwitchRow
            label={t('settings.appearance.sidebar.hideEmpty')}
            hint={t('settings.appearance.sidebar.hideEmptyHint')}
            checked={extra.hideEmptyChannels}
            onChange={(hideEmptyChannels) => patchExtra({ hideEmptyChannels })}
          />
        </Rows>
      </Section>

      <Section
        title={t('settings.language.title')}
        description={`${t('settings.language.description')} ${t('settings.language.accountNote')}`}
      >
        {/* A list, not a segmented control: it has to hold however many
            languages the instance ships. */}
        <div aria-busy={languageBusy || undefined}>
          <RadioList
            label={t('settings.language.title')}
            manual
            value={localeOptions.choice}
            disabled={languageBusy}
            onChange={(choice) => void pickLanguage(choice)}
            options={[
              { value: 'system', label: t('settings.language.system') },
              ...localeOptions.locales.map((locale) => ({
                value: locale.code,
                label: locale.name,
                lang: locale.code,
                hint: [
                  locale.englishName !== locale.name ? locale.englishName : null,
                  locale.status === 'partial' ? t('settings.language.partial') : null,
                ]
                  .filter(Boolean)
                  .join(' · '),
              })),
            ]}
          />
        </div>
        {localeOptions.locales.some((locale) => locale.status === 'partial') ? (
          <Hint className="mt-3">{t('settings.language.partialHint')}</Hint>
        ) : null}
      </Section>
    </SettingsShell>
  );
}
