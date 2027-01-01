'use client';

import Link from 'next/link';
import { useT } from '@/lib/i18n/client';
import { useLobbyVoice } from './LobbyVoiceProvider';
import { SidebarGroup } from './SidebarGroup';
import type { InstalledApp } from './page';

/**
 * The community's activities, in the sidebar: one entry, in the grammar of
 * a channel row, that opens the hub in the centre column. The apps
 * themselves are listed there; the row says how many there are.
 */
export function LobbyAppsSection({
  apps,
  voiceChannelId,
  voiceChannelName,
  serverId,
  appSettingsHref,
}: {
  apps: InstalledApp[];
  /** Where an activity would start — the active or first voice channel. */
  voiceChannelId: string | null;
  voiceChannelName: string;
  serverId: string | null;
  /** Where this viewer installs apps — null when they may not (no link drawn). */
  appSettingsHref: string | null;
}) {
  const t = useT();
  const voice = useLobbyVoice();
  const open = Boolean(serverId && voiceChannelId);
  const active =
    voice.mainViewMode === 'activity' &&
    voice.activeActivityChannel?.channelId === voiceChannelId;

  const openHub = () => {
    if (!voiceChannelId) return;
    voice.openActivities({ channelId: voiceChannelId, channelName: voiceChannelName });
  };

  return (
    <SidebarGroup
      id="activities"
      title={t('lobby.apps.title')}
      action={
        appSettingsHref ? (
          <Link
            href={appSettingsHref}
            title={t('lobby.apps.manage')}
            aria-label={t('lobby.apps.manage')}
            className="grid size-7 flex-none place-items-center rounded-md text-text-muted transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden>add</span>
          </Link>
        ) : null
      }
    >
      {(collapsed) =>
        collapsed && !active ? null : apps.length === 0 ? (
          <p className="px-2 py-1 text-[12px] leading-4 text-text-secondary">
            {appSettingsHref ? (
              <>
                {t('lobby.apps.emptyLead')}{' '}
                <Link href={appSettingsHref} className="text-primary hover:underline">
                  {t('lobby.apps.emptyInstallLink')}
                </Link>
                .
              </>
            ) : (
              t('lobby.apps.emptyMember')
            )}
          </p>
        ) : (
          <button
            type="button"
            data-mobile-nav-close
            onClick={openHub}
            disabled={!open}
            aria-current={active ? 'page' : undefined}
            title={open ? apps.map((app) => app.name).join(', ') : t('lobby.apps.needsVoice')}
            className={`flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 [.lf-density-compact_&]:min-h-7 [.lf-density-compact_&]:py-0.5 ${
              active
                ? 'bg-surface-container-high text-text-primary'
                : 'text-text-secondary hover:bg-surface-container hover:text-text-primary'
            }`}
          >
            <span className={`material-symbols-outlined flex-none text-[20px] ${active ? 'text-primary' : 'text-text-muted'}`} aria-hidden>
              stadia_controller
            </span>
            <span className="min-w-0 flex-1 truncate text-[14px] font-medium leading-5">{t('lobby.apps.playTogether')}</span>
            <span className="flex-none text-[12px] text-text-secondary" data-testid="lobby-apps-count">{apps.length}</span>
          </button>
        )
      }
    </SidebarGroup>
  );
}
