'use client';

import type { CSSProperties } from 'react';
import { deriveAccent, type ResolvedTheme } from '@/lib/accent';
import type { AppearanceExtra, ThemeChoice } from '@/lib/appearance';
import { avatarTone } from '@/lib/avatar-tone';
import { useT } from '@/lib/i18n/client';

/**
 * The lobby in miniature, drawn with the same tokens as the lobby itself:
 * the page already wears the chosen theme and accent, so this follows by
 * inheritance, and density, spacing and avatars come from the props.
 * Decorative — everything it shows is said by the controls around it.
 */
export function AppearancePreview({ extra }: { extra: AppearanceExtra }) {
  const t = useT();
  const compact = extra.density === 'compact';
  const row = `flex items-center gap-2 rounded-md px-2 text-[0.8125rem] font-medium ${compact ? 'h-6' : 'h-[1.875rem]'}`;
  const people = [
    { name: 'Deniz', text: t('settings.appearance.preview.message'), time: '16:20' },
    { name: 'Mira', text: t('settings.appearance.preview.reply'), time: '16:21' },
  ];
  return (
    <div
      aria-hidden
      data-testid="appearance-preview"
      data-density={extra.density}
      className="flex h-64 select-none overflow-hidden rounded-xl border border-border-subtle bg-background"
    >
      <div className="hidden w-44 flex-none flex-col border-r border-border-subtle bg-surface sm:flex">
        <div className="flex h-11 items-center px-3 text-sm font-semibold text-text-primary">
          <span className="truncate">{t('settings.appearance.preview.community')}</span>
        </div>
        <div className="min-h-0 flex-1 space-y-px px-2 pt-1">
          <p className="px-2 pb-1 text-xs font-semibold text-text-secondary">{t('settings.appearance.preview.textChannels')}</p>
          <div className={`${row} bg-surface-container-high text-text-primary`}>
            <span className="material-symbols-outlined text-[18px] text-primary">tag</span>
            {t('settings.appearance.preview.channel')}
          </div>
          <div className={`${row} text-text-secondary`}>
            <span className="material-symbols-outlined text-[18px] text-text-muted">tag</span>
            {t('settings.appearance.preview.channel2')}
          </div>
          <p className="px-2 pb-1 pt-3 text-xs font-semibold text-text-secondary">{t('settings.appearance.preview.voiceChannels')}</p>
          <div className={`${row} text-text-primary`}>
            <span className="material-symbols-outlined text-[18px] text-ember">volume_up</span>
            {t('settings.appearance.preview.voiceBusy')}
          </div>
          {extra.hideEmptyChannels ? null : (
            <div className={`${row} text-text-secondary`}>
              <span className="material-symbols-outlined text-[18px] text-text-muted">volume_up</span>
              {t('settings.appearance.preview.voiceEmpty')}
            </div>
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 flex-none items-center gap-2 border-b border-border-subtle px-4 text-sm font-semibold text-text-primary">
          <span className="material-symbols-outlined text-[18px] text-text-muted">tag</span>
          {t('settings.appearance.preview.channel')}
        </div>
        <div className={`flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-4 pb-3 ${extra.compactMessageSpacing ? 'gap-1.5' : 'gap-3.5'}`}>
          {people.map((person) => (
            <div key={person.name} className="flex gap-3">
              {extra.showAvatarsInChat ? (
                <span
                  className="grid size-8 flex-none place-items-center rounded-full text-sm font-semibold text-white"
                  style={{ backgroundColor: avatarTone(person.name) }}
                >
                  {person.name.charAt(0)}
                </span>
              ) : null}
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-5 text-text-primary">
                  {person.name} <span className="ml-1 text-xs font-normal text-text-muted">{person.time}</span>
                </p>
                <p className="truncate text-sm leading-5 text-text-primary">{person.text}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="mx-4 mb-4 flex h-10 flex-none items-center justify-between rounded-lg bg-surface-container pl-3 pr-1.5 text-[0.8125rem] text-text-muted">
          <span className="truncate">{t('settings.appearance.preview.composer', { channel: t('settings.appearance.preview.channel') })}</span>
          <span className="grid size-7 flex-none place-items-center rounded-md bg-primary text-on-primary">
            <span className="material-symbols-outlined text-[16px]">send</span>
          </span>
        </div>
      </div>
    </div>
  );
}

/** One theme's own colours, whatever the page wears: the scope class re-declares every token. */
function ThemeSwatch({ theme, accent, className = '' }: { theme: ResolvedTheme; accent: string; className?: string }) {
  const derived = deriveAccent(accent, theme);
  return (
    <span
      aria-hidden
      className={`lf-theme-${theme} flex overflow-hidden bg-background ${className}`}
      style={{ '--lf-user-accent': derived.accent } as CSSProperties}
    >
      <span className="flex w-1/3 flex-none flex-col gap-1 bg-surface p-1.5">
        <span className="h-1.5 w-full rounded-full bg-surface-container-high" />
        <span className="h-1.5 w-3/4 rounded-full bg-surface-container" />
      </span>
      <span className="flex flex-1 flex-col justify-end gap-1 p-1.5">
        <span className="h-1.5 w-1/2 rounded-full bg-text-primary" />
        <span className="h-1.5 w-3/4 rounded-full bg-text-muted" />
        <span className="mt-1 h-2 w-full rounded-sm bg-surface-container">
          <span className="ml-auto block h-full w-1/4 rounded-sm bg-primary" />
        </span>
      </span>
    </span>
  );
}

/** What a theme looks like; "system" shows the two it switches between. */
export function ThemeThumb({ theme, accent }: { theme: ThemeChoice; accent: string }) {
  return (
    <span className="flex h-16 overflow-hidden rounded-lg border border-border-subtle">
      {theme === 'system' ? (
        <>
          <ThemeSwatch theme="light" accent={accent} className="w-1/2" />
          <ThemeSwatch theme="dark" accent={accent} className="w-1/2" />
        </>
      ) : (
        <ThemeSwatch theme={theme} accent={accent} className="w-full" />
      )}
    </span>
  );
}
