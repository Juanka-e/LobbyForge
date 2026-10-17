'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useCallback, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/lib/i18n/client';
import type { Params } from '@/lib/i18n/core';
import { useLobbyVoice, type LobbyVoiceParticipant } from './LobbyVoiceProvider';
import { ProfileTrigger } from './ProfileCardProvider';
import { VoiceAvatar } from './VoiceAvatar';
import { GENERIC_REFUSAL_KEY, profileActionErrorMessage } from '@/lib/profile-action-errors';
import { VoiceStatusIcon } from './VoiceStatusIcon';
import Link from 'next/link';
import { useEmailRestriction, useVerifyEmailAction } from '@/components/email-verification/EmailUnverifiedNotice';

/**
 * Voice channels list for the sidebar. Each voice channel is a button
 * that connects the user inline via `LobbyVoiceProvider.connectToChannel`.
 *
 * The active channel's roster reads from the LiveKit participants
 * (real speaking/mute indicators). Non-connected channels read from
 * a periodic server-wide presence poll (every 10s) so users see who
 * else is in voice across all channels, not just their own.
 */

interface Channel {
  id: string;
  name: string;
  category: 'text' | 'voice';
}

interface VoiceUser {
  id: string;
  name: string;
}

export interface LobbyVoiceChannelsProps {
  channels: Channel[];
  initialVoiceUsers?: VoiceUser[];
  initialVoiceUsersByChannel?: Record<string, VoiceUser[]>;
  initialActiveChannelId?: string | null;
  currentUserId: string | null;
  /** MUTE_MEMBERS: show the moderator server-mute control on participants. */
  canMuteMembers?: boolean;
  /**
   * Members this viewer outranks (never themselves or the owner): with
   * MUTE_MEMBERS they get "Disconnect from voice" in the roster. A hint
   * from the page — the route enforces the same rules.
   */
  voiceModerationTargetIds?: readonly string[];
  /**
   * user id → name for every member the page loaded, so someone who joins
   * a channel we are not in is named rather than "Unknown member".
   */
  knownNames?: Readonly<Record<string, string>>;
  /**
   * The channel settings page, for a viewer it will open for (Manage
   * Channels). Null — guests, members — draws no gear at all.
   */
  channelSettingsHref?: string | null;
}

interface PresenceEntry {
  userId: string;
  channelId: string;
  status?: string;
  lastSeen?: number;
}

const POLL_INTERVAL_MS = 10_000;

const NO_TARGETS: readonly string[] = [];

/**
 * The roster message for a refused disconnect, from the route's `code`
 * (the server's English `error` is never shown).
 */
export function disconnectErrorMessage(
  status: number,
  code: string | undefined,
  name: string
): { key: string; params?: Params } {
  switch (code) {
    case 'forbidden':
      return { key: 'lobbyMain.voice.disconnectError.forbidden' };
    case 'insufficient_rank':
      return { key: 'lobbyMain.voice.disconnectError.insufficientRank' };
    case 'actor_timed_out':
      return { key: 'lobbyMain.voice.disconnectError.timedOut' };
    case 'target_is_owner':
      return { key: 'lobbyMain.voice.disconnectError.owner' };
    case 'self_action':
      return { key: 'lobbyMain.voice.disconnectError.self' };
    case 'not_in_voice':
      return { key: 'lobbyMain.voice.disconnectError.notInVoice', params: { name } };
    case 'target_not_member':
      return { key: 'lobbyMain.voice.disconnectError.notMember', params: { name } };
    case 'voice_unavailable':
      return { key: 'lobbyMain.voice.disconnectError.unavailable' };
    default:
      if (status === 429) return { key: 'lobbyMain.voice.disconnectError.rateLimited' };
      if (status === 403) return { key: 'lobbyMain.voice.disconnectError.forbidden' };
      return { key: 'lobbyMain.voice.disconnectError.generic', params: { name, status } };
  }
}

export function LobbyVoiceChannels({
  channels,
  initialVoiceUsers = [],
  initialVoiceUsersByChannel = {},
  initialActiveChannelId = null,
  currentUserId,
  canMuteMembers = false,
  voiceModerationTargetIds = NO_TARGETS,
  knownNames,
  channelSettingsHref = null,
}: LobbyVoiceChannelsProps) {
  const t = useT();
  const voice = useLobbyVoice();
  // EMAIL.md §4.2: no voice for a restricted account. The channels stay
  // visible (who is in them is still readable); joining asks to verify.
  const emailLock = useEmailRestriction();
  const verifyEmail = useVerifyEmailAction();
  const lockHintId = useId();
  const [moderationError, setModerationError] = useState<string | null>(null);
  const [pendingMute, setPendingMute] = useState<string | null>(null);
  const [pendingDisconnect, setPendingDisconnect] = useState<string | null>(null);
  const moderationTargets = useMemo(() => new Set(voiceModerationTargetIds), [voiceModerationTargetIds]);
  const canDisconnect = (participant: LobbyVoiceParticipant) =>
    canMuteMembers &&
    !participant.isLocal &&
    participant.identity !== currentUserId &&
    moderationTargets.has(participant.identity);

  // beta-review: moderator server mute from the voice roster (the API
  // existed but had no UI). The server persists it and enforces it in
  // LiveKit; the roster icon updates from the participant's permissions.
  const setServerMute = useCallback(
    async (channelId: string, userId: string, muted: boolean) => {
      setPendingMute(userId);
      setModerationError(null);
      try {
        const res = await fetch(
          `/api/servers/${voice.serverId}/channels/${channelId}/members/${userId}/voice/mute`,
          {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ muted }),
          }
        );
        if (!res.ok) {
          // The gate's reason in the viewer's language (the profile card's
          // words), never the route's English text.
          const detail = (await res.json().catch(() => ({}))) as { code?: string };
          const message = profileActionErrorMessage('mute', { status: res.status, code: detail.code });
          setModerationError(
            message.key === GENERIC_REFUSAL_KEY
              ? t('lobbyMain.voice.muteFailedStatus', { status: res.status })
              : t(message.key, message.params)
          );
        }
      } catch {
        setModerationError(t('lobbyMain.voice.muteFailed'));
      } finally {
        setPendingMute(null);
      }
    },
    [t, voice.serverId]
  );

  // Discord-style "Disconnect from voice": no confirmation, no block —
  // the member can rejoin straight away (their own client says
  // "You were removed from the voice channel").
  const disconnectFromVoice = useCallback(
    async (channelId: string, userId: string, name: string) => {
      setPendingDisconnect(userId);
      setModerationError(null);
      try {
        const res = await fetch(
          `/api/servers/${voice.serverId}/channels/${channelId}/members/${userId}/voice/disconnect`,
          {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          }
        );
        if (!res.ok) {
          const detail = (await res.json().catch(() => ({}))) as { code?: string };
          const message = disconnectErrorMessage(res.status, detail.code, name);
          setModerationError(t(message.key, message.params));
        }
      } catch {
        setModerationError(t('lobbyMain.voice.disconnectError.network', { name }));
      } finally {
        setPendingDisconnect(null);
      }
    },
    [t, voice.serverId]
  );
  const connectedId = voice.activeChannelId;
  const voiceChannelIdsRef = useRef(new Set(channels.map((c) => c.id)));
  voiceChannelIdsRef.current = new Set(channels.map((c) => c.id));

  // Name cache: userId → displayName. Seeded from SSR, updated by polls.
  const [nameCache, setNameCache] = useState<Record<string, string>>(() => {
    const cache: Record<string, string> = { ...knownNames };
    if (currentUserId) cache[currentUserId] = t('lobbyMain.chat.you');
    for (const users of Object.values(initialVoiceUsersByChannel)) {
      for (const u of users) cache[u.id] = u.name;
    }
    for (const u of initialVoiceUsers) cache[u.id] = u.name;
    return cache;
  });

  // Polled presence: channelId → userIds (only for voice channels).
  const [polledVoiceUsers, setPolledVoiceUsers] = useState<Record<string, string[]>>(
    () => {
      const map: Record<string, string[]> = {};
      for (const [chId, users] of Object.entries(initialVoiceUsersByChannel)) {
        if (voiceChannelIdsRef.current.has(chId)) {
          map[chId] = users.map((u) => u.id);
        }
      }
      if (initialActiveChannelId && initialVoiceUsers.length > 0) {
        map[initialActiveChannelId] = initialVoiceUsers.map((u) => u.id);
      }
      return map;
    }
  );

  const refreshPresence = useCallback(async () => {
    try {
      const res = await fetch(`/api/presence?serverId=${encodeURIComponent(voice.serverId)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as { presences?: PresenceEntry[] };
      if (!data.presences) return;

      const byChannel: Record<string, string[]> = {};
      for (const p of data.presences) {
        if (p.channelId && voiceChannelIdsRef.current.has(p.channelId)) {
          if (!byChannel[p.channelId]) byChannel[p.channelId] = [];
          byChannel[p.channelId].push(p.userId);
        }
      }
      setPolledVoiceUsers(byChannel);
    } catch {
      // Network hiccup — next poll retries.
    }
  }, [voice.serverId]);

  useEffect(() => {
    void refreshPresence();
    const id = window.setInterval(refreshPresence, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [refreshPresence]);

  // Remember every name the voice room tells us, so a member keeps their
  // name in another channel's list after they leave ours. A placeholder
  // ("Unknown member") is never cached; a real name replaces an older one.
  useEffect(() => {
    setNameCache((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const p of voice.participants) {
        if (!p.identity || p.isLocal || p.nameKnown === false || !p.name) continue;
        if (next[p.identity] !== p.name) {
          next[p.identity] = p.name;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [voice.participants]);

  return (
    <div>
      <div className="flex items-center justify-between px-2 mb-1.5 group cursor-pointer">
        <h3 className="text-[12px] font-semibold uppercase leading-4 tracking-[0.04em] text-text-secondary group-hover:text-text-primary transition-colors">
          {t('lobbyMain.voice.heading')}
        </h3>
        {/* A hint that channels can be added — only for those who can. */}
        {channelSettingsHref ? (
          <span
            className="material-symbols-outlined text-[16px] opacity-0 group-hover:opacity-100 transition-opacity text-text-secondary"
            aria-hidden
          >
            add
          </span>
        ) : null}
      </div>
      {emailLock.restricted ? (
        <p id={lockHintId} className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] text-text-secondary">
          <span className="material-symbols-outlined text-[14px]" aria-hidden>lock</span>
          {t('emailVerification.restricted.action.voice')}
        </p>
      ) : null}
      {verifyEmail.dialog}
      <ul className="space-y-[2px]">
        {channels.length === 0 ? (
          <li className="px-2 py-1 text-label-xs text-text-muted italic">
            {t('lobbyMain.voice.empty')}
          </li>
        ) : null}
        {channels.map((c) => {
          const isConnected = c.id === connectedId;
          const isConnecting = c.id === voice.activeChannelId && voice.connecting;
          const joinLocked = emailLock.restricted && !isConnected;

          // For the connected channel: use LiveKit participants (real-time).
          // For other channels: use polled presence data.
          let participants: LobbyVoiceParticipant[];
          if (isConnected) {
            participants = voice.participants;
          } else {
            const userIds = polledVoiceUsers[c.id] ?? [];
            participants = userIds.map((uid) => ({
              id: uid,
              identity: uid,
              name: nameCache[uid] ?? t('lobby.voice.unknownMember'),
              nameKnown: uid in nameCache,
              isLocal: uid === currentUserId,
              isSpeaking: false,
              micEnabled: true,
              cameraEnabled: false,
              hasScreenShare: false,
            }));
          }

          return (
            <li key={c.id}>
              <div
                className={
                  isConnected
                    ? 'w-full flex items-center justify-between rounded-md text-text-primary bg-surface-container-high transition-colors group'
                    : 'w-full flex items-center justify-between rounded-md hover:text-text-secondary hover:bg-surface-container transition-colors group text-text-secondary'
                }
              >
                <button
                  type="button"
                  data-mobile-nav-close
                  onClick={() => {
                    if (isConnected) {
                      voice.setMainViewMode('voice');
                    } else if (joinLocked) {
                      verifyEmail.request();
                    } else {
                      void voice.connectToChannel(c.id);
                    }
                  }}
                  aria-describedby={joinLocked ? lockHintId : undefined}
                  className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
                >
                  <span
                    className={
                      isConnected
                        ? 'material-symbols-outlined text-[18px] text-primary'
                        : 'material-symbols-outlined text-[18px] opacity-70'
                    }
                  >
                    volume_up
                  </span>
                  <span className="text-[15px] font-medium truncate">{c.name}</span>
                  {isConnecting ? (
                    <span className="text-[10px] uppercase tracking-wider text-text-muted ml-1">
                      {t('lobbyMain.voice.connecting')}
                    </span>
                  ) : null}
                  {!isConnected && participants.length > 0 ? (
                    <span className="text-[10px] text-text-muted ml-1">
                      {t('lobbyMain.voice.inVoice', { count: participants.length })}
                    </span>
                  ) : null}
                  {joinLocked ? (
                    <span className="material-symbols-outlined ml-auto text-[14px] text-text-muted" aria-hidden>
                      lock
                    </span>
                  ) : null}
                </button>
                {isConnected ? (
                  <button
                    type="button"
                    data-mobile-nav-close
                    onClick={() => voice.setMainViewMode('voice')}
                    className="grid size-7 flex-none place-items-center rounded text-primary hover:bg-surface-raised"
                    title={t('lobbyMain.voice.openTitle')}
                    aria-label={t('lobbyMain.voice.openLabel', { name: c.name })}
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden>video_call</span>
                  </button>
                ) : null}
                {channelSettingsHref ? (
                  <Link
                    href={channelSettingsHref}
                    className="mr-1 grid size-7 flex-none place-items-center rounded text-text-secondary opacity-0 transition-opacity hover:bg-surface-raised hover:text-text-primary group-hover:opacity-100 focus-visible:opacity-100"
                    title={t('lobbyMain.voice.settingsTitle')}
                    aria-label={t('lobbyMain.voice.settingsLabel', { name: c.name })}
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden>settings</span>
                  </Link>
                ) : null}
              </div>
              {participants.length > 0 ? (
                <ul className="ml-6 mt-1 space-y-1 pb-2">
                  {participants.map((u) => (
                    <ParticipantRow
                      key={u.id}
                      name={u.name}
                      actions={
                        canDisconnect(u)
                          ? [
                              {
                                id: 'disconnect',
                                icon: 'call_end',
                                label: t('lobbyMain.voice.disconnectFromVoice'),
                                disabled: pendingDisconnect === u.identity,
                                onSelect: () => void disconnectFromVoice(c.id, u.identity, u.name),
                              },
                            ]
                          : []
                      }
                    >
                      {/* A left click opens the profile card; right-click and
                          "⋮" keep the moderator menu. */}
                      <ProfileTrigger
                        userId={u.identity}
                        // A placeholder ("Unknown member") or "You" is no name for a card.
                        seed={u.nameKnown === false || u.isLocal ? { inVoice: true } : { displayName: u.name, inVoice: true }}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <span
                          className={
                            u.isSpeaking
                              ? 'w-6 h-6 flex-none rounded-full bg-secondary-container relative border-2 border-success is-speaking'
                              : 'w-6 h-6 flex-none rounded-full bg-secondary-container relative border-2 border-transparent'
                          }
                        >
                          <span className="absolute inset-0 flex items-center justify-center overflow-hidden rounded-full text-[10px] font-bold text-text-primary">
                            <VoiceAvatar userId={u.identity} name={u.name} />
                          </span>
                        </span>
                        <span
                          className={
                            u.isSpeaking
                              ? 'text-[14px] text-text-primary flex-1 truncate'
                              : 'text-[14px] text-text-secondary flex-1 truncate'
                          }
                        >
                          {u.name}
                        </span>
                      </ProfileTrigger>
                      {/* Icon-only statuses, each a named image (VoiceStatusIcon):
                          a screen reader used to read "mic_off". Deafen is a
                          local setting, so only your own row knows it. */}
                      {u.serverMuted ? (
                        <VoiceStatusIcon icon="block" label={t('lobbyMain.voice.serverMuted')} className="text-[14px] text-danger" />
                      ) : u.isLocal && voice.deafenEnabled ? (
                        <VoiceStatusIcon icon="headphones_off" label={t('lobbyMain.voice.deafened')} className="text-[14px] text-danger" />
                      ) : !u.micEnabled ? (
                        <VoiceStatusIcon icon="mic_off" label={t('lobby.voice.muted')} className="text-[14px] text-danger" />
                      ) : null}
                      {isConnected && canMuteMembers && !u.isLocal ? (
                        <button
                          type="button"
                          disabled={pendingMute === u.identity}
                          onClick={(event) => {
                            event.stopPropagation();
                            void setServerMute(c.id, u.identity, !u.serverMuted);
                          }}
                          title={
                            u.serverMuted
                              ? t('lobbyMain.voice.serverUnmute', { name: u.name })
                              : t('lobbyMain.voice.serverMute', { name: u.name })
                          }
                          aria-label={
                            u.serverMuted
                              ? t('lobbyMain.voice.serverUnmute', { name: u.name })
                              : t('lobbyMain.voice.serverMute', { name: u.name })
                          }
                          className="grid size-5 place-items-center rounded text-text-muted opacity-0 transition-opacity hover:text-danger group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-40"
                        >
                          <span className="material-symbols-outlined text-[14px]" aria-hidden>
                            {u.serverMuted ? 'mic' : 'mic_off'}
                          </span>
                        </button>
                      ) : null}
                      {u.cameraEnabled ? (
                        <VoiceStatusIcon icon="videocam" label={t('lobbyMain.voice.cameraOn')} className="text-[14px] text-primary" />
                      ) : null}
                      {u.hasScreenShare ? (
                        <VoiceStatusIcon icon="present_to_all" label={t('lobbyMain.voice.sharingScreen')} className="text-[14px] text-success" />
                      ) : null}
                    </ParticipantRow>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
      {moderationError ? (
        <p className="px-2 pt-1 text-[11px] text-danger" role="alert">
          {moderationError}
        </p>
      ) : null}
    </div>
  );
}

interface ParticipantAction {
  id: string;
  icon: string;
  label: string;
  disabled?: boolean;
  onSelect: () => void;
}

/** Gap between the row and its menu, in px (the old `mt-1`). */
const MENU_GAP = 4;

type MenuPosition = { top?: number; bottom?: number; right: number };

/**
 * Where the row's menu goes on screen: under the row's right edge, or
 * above it when there is no room below.
 */
function menuPosition(row: DOMRect, menuHeight: number): MenuPosition {
  const right = Math.max(0, window.innerWidth - row.right);
  const roomBelow = window.innerHeight - row.bottom - MENU_GAP;
  if (menuHeight > roomBelow && row.top - MENU_GAP > roomBelow) {
    return { bottom: window.innerHeight - row.top + MENU_GAP, right };
  }
  return { top: row.bottom + MENU_GAP, right };
}

/**
 * One roster entry. With moderator actions it gets a "⋮" menu (also on
 * right-click, like Discord): opening it focuses the first item, Escape
 * closes it and returns focus to the button, a click elsewhere or Tab
 * closes it.
 *
 * The menu is portalled to <body> with fixed positioning: the sidebar
 * sections fade in with an animation, which makes each a stacking context
 * while it runs, and an `absolute z-50` menu inside one could end up under
 * the next section ("Activities").
 */
function ParticipantRow({
  name,
  actions,
  children,
}: {
  name: string;
  actions: ParticipantAction[];
  children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const rootRef = useRef<HTMLLIElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const firstItemRef = useRef<HTMLButtonElement | null>(null);
  const hasActions = actions.length > 0;
  const menuLabel = t('lobbyMain.voice.participantActions', { name });

  // Place the menu next to its row before it paints, and keep it there
  // while the page or the sidebar scrolls.
  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const place = () => {
      const row = rootRef.current?.getBoundingClientRect();
      if (row) setPosition(menuPosition(row, menuRef.current?.offsetHeight ?? 0));
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  // Focus the first item once the menu is placed: until then it is
  // `visibility: hidden`, and a hidden element cannot take focus — Escape and
  // Tab are handled on the menu, so they would never arrive.
  const placed = position !== null;
  useEffect(() => {
    if (open && placed) firstItemRef.current?.focus();
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  // The actions can disappear while the menu is open (the member left).
  useEffect(() => {
    if (!hasActions) setOpen(false);
  }, [hasActions]);

  return (
    <li
      ref={rootRef}
      className="relative flex items-center gap-2 px-2 py-1 rounded-md hover:bg-surface-container/50 cursor-pointer group"
      onContextMenu={
        hasActions
          ? (event) => {
              event.preventDefault();
              setOpen(true);
            }
          : undefined
      }
    >
      {children}
      {hasActions ? (
        <>
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={menuLabel}
            title={menuLabel}
            onClick={(event) => {
              event.stopPropagation();
              setOpen((value) => !value);
            }}
            className={`grid size-5 place-items-center rounded text-text-muted transition-opacity hover:text-text-primary focus-visible:opacity-100 group-hover:opacity-100 ${
              open ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden>
              more_vert
            </span>
          </button>
          {open && typeof document !== 'undefined' ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={menuLabel}
              style={{
                position: 'fixed',
                top: position?.top,
                bottom: position?.bottom,
                right: position?.right ?? 0,
                // Measured first, shown once placed — never a flash in the corner.
                visibility: position ? 'visible' : 'hidden',
              }}
              className="z-50 w-56 rounded-lg border border-border-subtle bg-surface-floating p-1 shadow-xl"
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  setOpen(false);
                  triggerRef.current?.focus();
                } else if (event.key === 'Tab') {
                  // The menu now lives at the end of <body>: move focus back to
                  // the button first, so Tab carries on from the row as before.
                  setOpen(false);
                  triggerRef.current?.focus();
                }
              }}
            >
              {actions.map((action, index) => (
                <button
                  key={action.id}
                  ref={index === 0 ? firstItemRef : undefined}
                  type="button"
                  role="menuitem"
                  disabled={action.disabled}
                  onClick={(event) => {
                    event.stopPropagation();
                    setOpen(false);
                    action.onSelect();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-danger transition-colors hover:bg-danger/10 focus-visible:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden>
                    {action.icon}
                  </span>
                  {action.label}
                </button>
              ))}
            </div>,
            document.body
          ) : null}
        </>
      ) : null}
    </li>
  );
}
