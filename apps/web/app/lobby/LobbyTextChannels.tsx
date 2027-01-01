'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/lib/i18n/client';
import { getRealtimeClient } from '@/lib/realtime-client';
import { isInVoiceRoom } from '@/lib/voice-connection';
import {
  DEFAULT_NOTIFICATION_PREFS,
  loadNotificationPrefs,
  onNotificationPrefsChanged,
  playNotificationSound,
  shouldNotify,
  type NotificationPrefs,
} from '@/lib/notification-prefs';
import { useLobbyVoice } from './LobbyVoiceProvider';
import { useProfileCard } from './ProfileCardProvider';
import { SidebarGroup } from './SidebarGroup';
import { channelIcon, type ChannelKind } from './channel-kind';
import { useMutedChannels } from './channel-mute';
import { useChannelUnread } from './useChannelUnread';

/**
 * Text channel list for the sidebar. Clicking a channel switches the
 * main area to that channel's messages.
 *
 * docs/PROFILES.md "Mentions": a message elsewhere in this community that
 * names the viewer arrives on their own feed (`user:{uid}`, type `mention`;
 * the server sends it only to members who may read that channel). The
 * channel gets a red badge with the count until it is opened ("Unread
 * badge" in Settings → Notifications), and a hidden tab gets a desktop
 * notification. The open channel's own messages are the chat's job.
 *
 * A channel with messages the viewer has not read stands out (brighter,
 * semibold, a mark at the edge) unless they muted it; mentions always count.
 */

interface Channel {
  id: string;
  name: string;
  category: 'text' | 'voice';
  kind?: ChannelKind;
}

export interface LobbyTextChannelsProps {
  channels: Channel[];
  /**
   * The channel settings page, for a viewer it will open for (Manage
   * Channels). Without it the list shows no settings links.
   */
  channelSettingsHref?: string | null;
}

interface MentionEvent {
  serverId: string;
  channelId: string;
  fromUserId: string | null;
}

function parseMention(data: unknown): MentionEvent | null {
  if (!data || typeof data !== 'object') return null;
  const { type, serverId, channelId, fromUserId } = data as Record<string, unknown>;
  if (type !== 'mention' || typeof serverId !== 'string' || typeof channelId !== 'string') return null;
  return { serverId, channelId, fromUserId: typeof fromUserId === 'string' ? fromUserId : null };
}

/** The badge stops counting here ("9+"). */
const MAX_BADGE = 9;

export function LobbyTextChannels({ channels, channelSettingsHref = null }: LobbyTextChannelsProps) {
  const t = useT();
  const voice = useLobbyVoice();
  const profile = useProfileCard();
  const activeId = voice.activeTextChannelId;
  const serverId = voice.serverId;
  const currentUserId = profile?.currentUserId ?? null;
  // A DM or a game over the chat does not read the channel behind it.
  const { unread, mentions, addMention } = useChannelUnread(
    currentUserId ? serverId : null,
    voice.mainViewMode === 'chat' ? activeId : null
  );
  const channelIds = useMemo(() => channels.map((c) => c.id), [channels]);
  const muted = useMutedChannels(channelIds);
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_NOTIFICATION_PREFS);

  // Read in the event handler without resubscribing on every change.
  const latest = useRef({ activeId, channels, prefs, inVoice: false, profile });
  latest.current = {
    activeId,
    channels,
    prefs,
    inVoice: Boolean(voice.activeChannelId) && isInVoiceRoom(voice.connectionState),
    profile,
  };

  useEffect(() => {
    let cancelled = false;
    void loadNotificationPrefs().then((loaded) => {
      if (!cancelled) setPrefs(loaded);
    });
    const unsubscribe = onNotificationPrefsChanged(setPrefs);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // The list follows the community live (LobbyStructureSync): the open
  // channel renamed shows its new name; deleted, or no longer visible to
  // this viewer, the chat moves to the first channel left. Only while the
  // chat is what the centre shows — a DM or a voice room stays put.
  const { mainViewMode, activeTextChannelName, setActiveTextChannel } = voice;
  useEffect(() => {
    if (mainViewMode !== 'chat' || !activeId) return;
    const open = channels.find((c) => c.id === activeId);
    if (open) {
      if (open.name !== activeTextChannelName) setActiveTextChannel(open.id, open.name);
      return;
    }
    const first = channels[0];
    if (first) setActiveTextChannel(first.id, first.name);
  }, [channels, activeId, mainViewMode, activeTextChannelName, setActiveTextChannel]);

  useEffect(() => {
    if (!currentUserId || !serverId) return;
    const client = getRealtimeClient();
    return client.subscribe(`user:${currentUserId}`, (data) => {
      const event = parseMention(data);
      if (!event || event.serverId !== serverId) return;
      const now = latest.current;
      // The open channel shows (and notifies about) its own messages.
      if (event.channelId === now.activeId) return;
      const channel = now.channels.find((c) => c.id === event.channelId);
      if (!channel) return;
      addMention(event.channelId);
      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        shouldNotify(now.prefs, { mentioned: true, inVoice: now.inVoice, hidden: document.visibilityState !== 'visible' })
      ) {
        const author =
          (event.fromUserId ? now.profile?.seedFor(event.fromUserId)?.displayName : null) ?? t('lobbyMain.chat.unknownUser');
        new Notification(t('lobbyMain.text.mentionNotificationTitle', { author, channel: channel.name }), {
          body: t('lobbyMain.text.mentionNotificationBody'),
          silent: true,
          tag: `lf-mention:${event.channelId}`,
        });
        playNotificationSound(now.prefs.sound);
      }
    });
  }, [currentUserId, serverId, t, addMention]);

  return (
    <SidebarGroup
      id="text"
      title={t('lobbyMain.text.heading')}
      action={
        channelSettingsHref ? (
          <Link
            href={channelSettingsHref}
            title={t('lobby.sidebar.manageChannels')}
            aria-label={t('lobby.sidebar.manageChannels')}
            className="grid size-7 flex-none place-items-center rounded-md text-text-muted transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden>add</span>
          </Link>
        ) : null
      }
    >
      {(collapsed) => (
        <ul className="space-y-px">
          {channels.length === 0 ? (
            <li className="px-2 py-1 text-[12px] text-text-secondary">{t('lobbyMain.text.empty')}</li>
          ) : null}
          {channels.map((c) => {
            const active = c.id === activeId && voice.mainViewMode === 'chat';
            const mentionCount = !active && prefs.unreadBadge ? (mentions.get(c.id) ?? 0) : 0;
            const isMuted = muted.has(c.id);
            const isUnread = !active && prefs.unreadBadge && (mentionCount > 0 || (!isMuted && unread.has(c.id)));
            if (collapsed && !active && !isUnread) return null;
            return (
              <li key={c.id} className="relative">
                {isUnread ? (
                  <span className="absolute -left-2 top-1/2 h-2 w-1 -translate-y-1/2 rounded-r-full bg-text-primary" aria-hidden />
                ) : null}
                <button
                  type="button"
                  data-mobile-nav-close
                  data-mentions={mentionCount || undefined}
                  data-unread={isUnread || undefined}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => voice.setActiveTextChannel(c.id, c.name)}
                  className={`flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary [.lf-density-compact_&]:min-h-7 [.lf-density-compact_&]:py-0.5 ${
                    active
                      ? 'bg-surface-container-high text-text-primary'
                      : isUnread
                        ? 'text-text-primary hover:bg-surface-container'
                        : 'text-text-secondary hover:bg-surface-container hover:text-text-primary'
                  }`}
                >
                  <span
                    className={`material-symbols-outlined flex-none text-[20px] ${active ? 'text-primary' : 'text-text-muted'}`}
                    aria-hidden
                  >
                    {channelIcon(c.kind)}
                  </span>
                  <span className={`min-w-0 flex-1 truncate text-[14px] leading-5 ${isUnread ? 'font-semibold' : 'font-medium'}`}>
                    {c.name}
                  </span>
                  {isMuted ? (
                    <span className="material-symbols-outlined flex-none text-[16px] text-text-muted" role="img" aria-label={t('lobby.sidebar.muted')}>
                      notifications_off
                    </span>
                  ) : null}
                  {mentionCount ? (
                    <span
                      className="grid h-[18px] min-w-[18px] flex-none place-items-center rounded-full bg-danger px-1 text-[11px] font-bold leading-none text-background"
                      data-testid="channel-mention-badge"
                    >
                      <span aria-hidden>{mentionCount > MAX_BADGE ? `${MAX_BADGE}+` : mentionCount}</span>
                      <span className="sr-only">{t('lobbyMain.text.mentionCount', { count: mentionCount })}</span>
                    </span>
                  ) : isUnread ? (
                    <span className="sr-only">{t('lobby.dm.unread')}</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </SidebarGroup>
  );
}
