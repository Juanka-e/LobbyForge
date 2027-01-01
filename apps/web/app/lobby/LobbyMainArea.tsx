'use client';

import { useLobbyVoice } from './LobbyVoiceProvider';
import { useLiveMembers } from './LiveMembersProvider';
import { LobbyVoiceView } from './LobbyVoiceView';
import { LobbyDmView } from './LobbyDmView';
import { LobbyActivityView } from './LobbyActivityView';
import { LobbyLiveRoster } from './LobbyLiveRoster';
import { LobbyComposer } from './LobbyComposer';
import { useT } from '@/lib/i18n/client';
import { isInVoiceRoom } from '@/lib/voice-connection';
import type { LobbyAdminLinks } from '@/lib/admin-sections';
import { BotAvatar, BotBadge } from './BotIdentity';
import { WebhookAvatar, WebhookBadge } from './WebhookIdentity';
import { AppAvatar, AppBadge } from './AppIdentity';
import { InteractionAnnouncer, InteractionHeader } from './slash/InteractionRows';
import { useUserInteractionFeed } from './slash/useUserInteractionFeed';
import { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { Avatar } from '@/components/Avatar';
import { channelIcon, type ChannelKind } from './channel-kind';
import { setChannelMuted, useMutedChannels } from './channel-mute';
import { toggleMembersPanel, useMembersPanel } from './members-panel-state';
import { SearchPanel, type SearchHit } from './SearchPanel';
import type { ChatPollView } from '@/lib/chat-polls';

/**
 * LobbyMainArea — entry point. Splits into Live or Demo based on canVoice
 * to avoid calling useLobbyVoice() conditionally (React Rules of Hooks).
 */

interface ChatMessage {
  id: string;
  authorId: string | null;
  author: string;
  authorColor?: 'primary' | 'default';
  timestamp: string;
  createdAt: string;
  body: string;
  attachment?: { name: string; size: string };
  blocked?: boolean;
  pinned?: boolean;
  /** Set when a bot wrote the message — rendered with the BOT badge. */
  bot?: { id: string | null; name: string; type: string } | null;
  /** A bot's answer to a slash command: "↳ <user> used /<command>". */
  interaction?: { id: string; commandName: string; invokedBy: { id: string | null; name: string | null } } | null;
  /** Posted by an incoming channel webhook — rendered with the WEBHOOK badge. */
  webhook?: { id: string | null; name: string; displayName: string } | null;
  /** Posted by a game plugin during an activity — rendered with the APP badge. */
  app?: { pluginId: string; name: string } | null;
  /** A poll message: the poll as this viewer sees it. */
  poll?: ChatPollView | null;
}

interface Channel {
  id: string;
  name: string;
  category: 'text' | 'voice';
  kind?: ChannelKind;
  /** Text or announcement: polls can be posted here. */
  pollable?: boolean;
  /** The topic an admin set; null = none. */
  topic?: string | null;
}

interface LobbyData {
  serverName: string;
  serverId: string | null;
  textChannels: Channel[];
  voiceChannels: Channel[];
  activeTextChannel: Channel | null;
  activeVoiceChannel: Channel | null;
  currentUserId: string | null;
  currentDisplayName: string;
  messages: ChatMessage[];
  isLive: boolean;
  canManageMessages: boolean;
  canAddReactions?: boolean;
  /** Settings links resolved for this viewer (null: draw no control). */
  adminLinks: Pick<LobbyAdminLinks, 'appSettings'>;
  canStartActivities?: boolean;
  /** CREATE_POLLS + SEND_MESSAGES (the composer's "Create poll"). */
  canCreatePolls?: boolean;
  installedApps: Array<{
    id: string;
    name: string;
    summary: string | null;
    minPlayers: number | null;
    maxPlayers: number | null;
    trustLevel: string | null;
    sandboxed?: boolean;
    requiresVoice?: boolean;
  }>;
  members?: Array<{
    id: string;
    name: string;
    username?: string | null;
    roleName?: string | null;
    roleColor?: string | null;
    avatarUrl?: string | null;
    isGuest?: boolean;
  }>;
}

export function LobbyMainArea({ data, canVoice }: { data: LobbyData; canVoice: boolean }) {
  if (canVoice) {
    return <LobbyMainAreaLive data={data} />;
  }
  return <LobbyMainAreaDemo data={data} />;
}

/** Live mode — inside LobbyVoiceProvider, can safely use useLobbyVoice(). */
function LobbyMainAreaLive({ data }: { data: LobbyData }) {
  const t = useT();
  const voice = useLobbyVoice();
  // Ephemeral bot answers reach this member on their own topic, whatever
  // the centre column is showing.
  useUserInteractionFeed(data.isLive ? data.currentUserId : null);
  const [panel, setPanel] = useState<'search' | 'pinned' | null>(null);
  // A search result to land on; its channel may still have to open.
  const [jump, setJump] = useState<{ channelId: string; messageId: string; createdAt: string; nonce: number } | null>(null);
  // In the room — connected, or LiveKit reconnecting: a network blip must
  // not close the full-screen voice view (the footer says "Reconnecting...").
  const inVoice = isInVoiceRoom(voice.connectionState) && !!voice.activeChannelId;
  // Use the provider's active text channel (switchable from sidebar) or
  // fall back to the SSR-provided one.
  const activeTextChannel = data.textChannels.find((c) => c.id === voice.activeTextChannelId)
    ?? data.activeTextChannel;
  const channelName = activeTextChannel?.name ?? voice.activeTextChannelName ?? 'general';
  const activeChannelId = activeTextChannel?.id ?? voice.activeTextChannelId;
  const voiceChannelName = data.voiceChannels.find((c) => c.id === voice.activeChannelId)?.name ?? t('lobbyMain.voice.fallbackName');
  // docs/PROFILES.md "Live updates": newcomers and new names are mentionable at once.
  const liveMembers = useLiveMembers()?.members;
  const members = liveMembers ?? data.members;
  const memberMentions = useMemo(
    () =>
      (members ?? []).map((m) => ({
        userId: m.id,
        displayName: m.name,
        username: m.username ?? null,
        roleName: m.roleName,
        roleColor: m.roleColor,
        avatarUrl: m.avatarUrl,
      })),
    [members]
  );
  const composerChannels = useMemo(
    () => [...data.textChannels, ...data.voiceChannels],
    [data.textChannels, data.voiceChannels]
  );

  const mutedKey = useMemo(() => (activeChannelId ? [activeChannelId] : []), [activeChannelId]);
  const notificationsMuted = useMutedChannels(mutedKey).size > 0;
  const avatars = useMemo(() => new Map((members ?? []).map((m) => [m.id, m.avatarUrl ?? null])), [members]);

  // "Pinned" is about one channel; opening another closes it.
  useEffect(() => {
    setPanel((current) => (current === 'pinned' ? null : current));
    // So does a jump the reader left before it landed.
    setJump((current) => (current && current.channelId !== activeChannelId ? null : current));
  }, [activeChannelId]);
  // Once: the chat is built anew whenever its channel is opened, and would jump again.
  const jumpHandled = useCallback(() => setJump(null), []);
  const jumpCount = useRef(0);

  function jumpTo(hit: SearchHit) {
    jumpCount.current += 1;
    setJump({ channelId: hit.channelId, messageId: hit.id, createdAt: hit.createdAt, nonce: jumpCount.current });
    if (hit.channelId !== activeChannelId) {
      const target = data.textChannels.find((c) => c.id === hit.channelId);
      voice.setActiveTextChannel(hit.channelId, target?.name ?? hit.channelName);
    }
    // On a phone the panel covers the chat it points at.
    if (typeof window.matchMedia === 'function' && !window.matchMedia('(min-width: 640px)').matches) setPanel(null);
  }

  // The centre column is the single work surface: a conversation or the
  // activities hub takes it over instead of navigating away from the
  // lobby and throwing out the channel list, roster and voice controls.
  if (voice.mainViewMode === 'dm' && voice.activeDm) {
    return (
      <LobbyDmView
        // One instance per conversation: switching DMs never shows the last
        // one's late answer, nor sends its unsent draft to the new person.
        key={voice.activeDm.channelId}
        dm={voice.activeDm}
        currentUserId={data.currentUserId}
        currentDisplayName={data.currentDisplayName}
      />
    );
  }

  if (voice.mainViewMode === 'activity' && voice.activeActivityChannel && data.serverId) {
    return (
      <LobbyActivityView
        serverId={data.serverId}
        channelId={voice.activeActivityChannel.channelId}
        channelName={voice.activeActivityChannel.channelName}
        apps={data.installedApps}
        currentUserId={data.currentUserId}
        appSettingsHref={data.adminLinks.appSettings}
        canStartActivities={data.canStartActivities ?? false}
      />
    );
  }

  if (inVoice && voice.mainViewMode === 'voice' && voice.activeChannelId) {
    return (
      <main className="relative flex min-w-0 flex-1 flex-col bg-background">
        <LobbyVoiceView channelId={voice.activeChannelId} channelName={voiceChannelName} />
      </main>
    );
  }

  return (
    <main className="relative flex min-w-0 flex-1 flex-col bg-background text-[14px]">
      <ChannelHeader
        channelName={channelName}
        kind={activeTextChannel?.kind}
        topic={activeTextChannel?.topic ?? null}
        panel={panel}
        onPanel={(next) => setPanel((current) => (current === next ? null : next))}
        notificationsMuted={notificationsMuted}
        onToggleNotifications={() => {
          if (activeChannelId) setChannelMuted(activeChannelId, !notificationsMuted);
        }}
        voiceChannelId={voice.activeChannelId ?? data.activeVoiceChannel?.id ?? null}
        onOpenActivities={(channelId) =>
          voice.openActivities({
            channelId,
            channelName:
              data.voiceChannels.find((c) => c.id === channelId)?.name
              ?? t('lobbyMain.channel.thisRoom'),
          })
        }
      />
      {panel && data.serverId ? (
        <SearchPanel
          key={panel}
          serverId={data.serverId}
          mode={panel}
          channelId={activeChannelId}
          channelName={channelName}
          avatarFor={(userId) => avatars.get(userId) ?? null}
          onJump={jumpTo}
          onClose={() => setPanel(null)}
        />
      ) : null}
      <MessagesArea
        data={data}
        activeChannelId={activeChannelId}
        channelName={channelName}
        jumpTo={jump && jump.channelId === activeChannelId ? jump : null}
        onJumpHandled={jumpHandled}
      />
      <LobbyComposer
        channelName={channelName}
        serverId={data.serverId}
        channelId={activeChannelId}
        live={data.isLive}
        members={memberMentions}
        channels={composerChannels}
        canCreatePolls={Boolean(data.canCreatePolls && activeTextChannel?.pollable)}
      />
      <InteractionAnnouncer />
    </main>
  );
}

/** Demo mode — no voice provider, no hooks violations. */
function LobbyMainAreaDemo({ data }: { data: LobbyData }) {
  const channelName = data.activeTextChannel?.name ?? 'general';
  return (
    <main className="relative flex min-w-0 flex-1 flex-col bg-background text-[14px]">
      <ChannelHeader channelName={channelName} topic={data.activeTextChannel?.topic ?? null} />
      <MessagesArea data={data} activeChannelId={data.activeTextChannel?.id ?? null} channelName={channelName} jumpTo={null} />
      <LobbyComposer
        channelName={channelName}
        serverId={data.serverId}
        channelId={data.activeTextChannel?.id ?? null}
        live={data.isLive}
        members={[]}
      />
    </main>
  );
}

/** The open channel, and the tools that act on it. The demo lobby has no tools. */
function ChannelHeader({
  channelName,
  kind,
  topic = null,
  panel = null,
  onPanel,
  notificationsMuted = false,
  onToggleNotifications,
  voiceChannelId = null,
  onOpenActivities,
}: {
  channelName: string;
  kind?: ChannelKind;
  /** The channel's own topic; nothing is shown without one. */
  topic?: string | null;
  panel?: 'search' | 'pinned' | null;
  onPanel?: (panel: 'search' | 'pinned') => void;
  notificationsMuted?: boolean;
  onToggleNotifications?: () => void;
  voiceChannelId?: string | null;
  onOpenActivities?: (channelId: string) => void;
}) {
  const t = useT();
  const members = useMembersPanel();
  return (
    <header className="sticky top-0 z-10 flex h-14 flex-none items-center justify-between gap-2 border-b border-border-subtle bg-background pl-14 pr-2 md:pl-4">
      <div className="flex min-w-0 items-center gap-2">
        <span className="material-symbols-outlined flex-none text-[22px] text-text-muted" aria-hidden>{channelIcon(kind)}</span>
        <h2 className="min-w-0 flex-none max-w-full truncate text-[15px] font-semibold text-text-primary" title={channelName}>{channelName}</h2>
        {topic ? (
          <>
            <div className="mx-1.5 hidden h-5 w-px flex-none bg-border-strong md:block" />
            <p className="hidden min-w-0 truncate text-[13px] text-text-secondary md:block" title={topic} data-testid="channel-topic">
              {topic}
            </p>
          </>
        ) : null}
      </div>
      <div className="flex flex-none items-center gap-0.5">
        {voiceChannelId && onOpenActivities ? (
          <HeaderButton
            icon="stadia_controller"
            title={t('lobbyMain.channel.activitiesTitle')}
            label={t('lobbyMain.activities.title')}
            onClick={() => onOpenActivities(voiceChannelId)}
          />
        ) : null}
        {onToggleNotifications ? (
          <HeaderButton
            icon={notificationsMuted ? 'notifications_off' : 'notifications'}
            label={notificationsMuted ? t('lobbyMain.channel.notificationsEnable') : t('lobbyMain.channel.notificationsMute')}
            className="hidden sm:grid"
            onClick={onToggleNotifications}
          />
        ) : null}
        {onPanel ? (
          <>
            <HeaderButton icon="push_pin" label={t('lobbyMain.channel.showPinned')} pressed={panel === 'pinned'} onClick={() => onPanel('pinned')} />
            <HeaderButton icon="search" label={t('lobby.search.title')} pressed={panel === 'search'} onClick={() => onPanel('search')} />
            <HeaderButton
              icon="group"
              label={t('lobby.members.toggle')}
              pressed={members.docked}
              className="hidden lg:grid"
              onClick={toggleMembersPanel}
            />
            {/* Over the chat on narrow screens, where "docked" means nothing. */}
            <HeaderButton
              icon="group"
              label={t('lobby.members.show')}
              className="grid lg:hidden"
              onClick={toggleMembersPanel}
            />
          </>
        ) : null}
      </div>
    </header>
  );
}

function HeaderButton({
  icon,
  label,
  title = label,
  pressed,
  className = 'grid',
  onClick,
}: {
  icon: string;
  label: string;
  title?: string;
  /** A toggle's state; left out for a plain button. */
  pressed?: boolean;
  className?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      aria-label={label}
      title={title}
      className={`size-9 flex-none place-items-center rounded-lg transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
        pressed ? 'text-text-primary' : 'text-text-secondary'
      } ${className}`}
    >
      <span
        className="material-symbols-outlined text-[20px]"
        style={pressed ? { fontVariationSettings: "'FILL' 1" } : undefined}
        aria-hidden
      >
        {icon}
      </span>
    </button>
  );
}

function MessagesArea({
  data,
  activeChannelId,
  channelName,
  jumpTo,
  onJumpHandled,
}: {
  data: LobbyData;
  activeChannelId: string | null;
  channelName: string;
  jumpTo: { messageId: string; createdAt: string; nonce: number } | null;
  onJumpHandled?: () => void;
}) {
  const liveMembers = useLiveMembers()?.members;
  const members = liveMembers ?? data.members;
  const knownNames = useMemo(() => {
    const names: Record<string, string> = {};
    if (data.currentUserId) names[data.currentUserId] = data.currentDisplayName;
    for (const m of data.messages) if (m.authorId) names[m.authorId] = m.author;
    // Members too: the "↳ <user> used /<command>" header names whoever ran
    // the command, who need not have written anything in the loaded window.
    // Live rows last, so a renamed member reads with their new name.
    for (const member of members ?? []) names[member.id] = member.name;
    return names;
  }, [data.currentUserId, data.currentDisplayName, data.messages, members]);

  if (data.isLive && data.serverId && activeChannelId) {
    // The page rendered one channel's messages; any other loads its own.
    const isInitialChannel = activeChannelId === data.activeTextChannel?.id;
    return (
      <LobbyLiveRoster
        key={activeChannelId}
        data={{
          serverId: data.serverId,
          channelId: activeChannelId,
          channelName,
          currentUserId: data.currentUserId,
          voiceChannelId: null,
          initialMessages: isInitialChannel ? data.messages : [],
          knownNames,
          canManageMessages: data.canManageMessages,
          canAddReactions: data.canAddReactions,
        }}
        jumpTo={jumpTo}
        onJumpHandled={onJumpHandled}
      />
    );
  }
  return (
    <div className="flex-1 overflow-y-auto flex flex-col-reverse gap-4 px-4 py-4">
      {data.messages.map((m) => (
        <Message key={m.id} message={m} />
      ))}
      <ChannelWelcome channelName={data.activeTextChannel?.name ?? 'general'} />
    </div>
  );
}

function Message({ message }: { message: ChatMessage }) {
  const t = useT();
  if (message.blocked) {
    return (
      <div className="flex gap-4 group p-2 -mx-2 rounded-lg opacity-50">
        <div className="w-10 h-10 rounded-full bg-surface-container flex-shrink-0 mt-1 flex items-center justify-center">
          <span className="material-symbols-outlined text-danger text-[20px]">block</span>
        </div>
        <div className="flex flex-col w-full">
          <span className="text-[14px] font-medium text-text-muted">{t('lobbyMain.chat.blockedUser')}</span>
          <p className="mt-0.5 text-[14px] text-text-muted">{message.body}</p>
        </div>
      </div>
    );
  }
  const authorColorClass = message.authorColor === 'primary' ? 'text-primary' : 'text-text-primary';
  return (
    <div data-chat-message data-bot-message={message.bot ? 'true' : undefined} data-webhook-message={message.webhook ? 'true' : undefined} data-app-message={message.app ? 'true' : undefined} className="flex gap-4">
      {message.bot ? (
        <BotAvatar size="md" className="mt-1" />
      ) : message.webhook ? (
        <WebhookAvatar className="mt-1" />
      ) : message.app ? (
        <AppAvatar className="mt-1" />
      ) : (
        <div data-chat-avatar className="chat-avatar mt-0.5 flex-none">
          <Avatar userId={message.authorId} name={message.author} locale={t.locale} size={40} />
        </div>
      )}
      <div className="flex flex-col w-full min-w-0">
        {message.bot && message.interaction ? (
          <InteractionHeader
            user={message.interaction.invokedBy.name ?? t('lobbyMain.chat.unknownUser')}
            command={message.interaction.commandName}
          />
        ) : null}
        <div className="flex items-baseline gap-2">
          <span className={`text-[15px] font-semibold ${authorColorClass}`}>{message.author}</span>
          {message.bot ? (
            <BotBadge className="self-center" />
          ) : message.webhook ? (
            <WebhookBadge className="self-center" />
          ) : message.app ? (
            <AppBadge name={message.author} className="self-center" />
          ) : null}
          <span className="text-[12px] text-text-secondary">{message.timestamp}</span>
        </div>
        <p className="whitespace-pre-wrap text-[15px] leading-[22px] text-text-primary">{message.body}</p>
      </div>
    </div>
  );
}

function ChannelWelcome({ channelName }: { channelName: string }) {
  const t = useT();
  return (
    <div className="flex flex-col items-start pb-4 pt-12">
      <div className="w-16 h-16 rounded-full bg-surface-container flex items-center justify-center mb-4">
        <span className="material-symbols-outlined text-[32px] text-text-primary">tag</span>
      </div>
      <h1 className="mb-1 text-2xl font-bold text-text-primary">
        {t('lobbyMain.channel.welcomeTitle', { name: channelName })}
      </h1>
      <p className="text-[15px] text-text-secondary">
        {t('lobbyMain.channel.welcomeBody', { name: channelName })}
      </p>
    </div>
  );
}
