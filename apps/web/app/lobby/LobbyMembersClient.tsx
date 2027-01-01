'use client';

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { getRealtimeClient } from '@/lib/realtime-client';
import { MemberBlockButton } from './MemberBlockButton';
import { BotAvatar, BotBadge, BotProfilePopover, type LobbyBot } from './BotIdentity';
import { useProfileCard } from './ProfileCardProvider';
import { useLiveMembers } from './LiveMembersProvider';
import { VoiceStatusIcon } from './VoiceStatusIcon';
import { useT } from '@/lib/i18n/client';
import { Avatar } from '@/components/Avatar';
import { closeMembersOverlay, useMembersPanel } from './members-panel-state';
import { displayRoleOf } from '@/lib/display-role';
import type { ProfileRoleView } from '@/lib/member-profile';
import {
  PRESENCE_DOT_CLASS,
  PRESENCE_LABEL_KEYS,
  toPresenceStatus,
  type PresenceStatus,
} from '@/lib/presence-status';

/**
 * Real-time members panel. Subscribes to presence WS topic + polls as
 * fallback. A member row opens the lobby's one profile card
 * (ProfileCardProvider), seeded with the row's LIVE status; a bot row
 * opens the bot profile. Only one of them is open at a time.
 */

interface Member {
  id: string;
  name: string;
  globalDisplayName?: string;
  nickname?: string | null;
  status: 'in-voice' | 'online' | 'offline';
  /** The status the member chose (drives the dot color). */
  presence?: PresenceStatus;
  muted?: boolean;
  grayscale?: boolean;
  roleName?: string | null;
  roleColor?: string | null;
  isGuest?: boolean;
  username?: string | null;
  /** Short image URL from the server (security-review FILE-001) — never a data URL. */
  avatarUrl?: string | null;
  /** Banner reference; turned into a URL only when the popover opens. */
  bannerRef?: string | null;
  statusText?: string | null;
  bio?: string | null;
  pronouns?: string | null;
  accentColor?: string | null;
  roles?: Array<{ id: string; name: string; color: string | null; icon: string | null; position: number; displaySeparately: boolean }>;
}

type MemberRole = NonNullable<Member['roles']>[number];

/**
 * A member with the roles the profile API answered last (see
 * `memberRoles` in ProfileCardProvider): their role groups, name colour
 * and display role follow a change made in a profile card at once.
 * `displaySeparately` comes with the answer; a role it lacks it for keeps
 * what the page render knew about that role.
 */
function withRoles(member: Member, roles: readonly ProfileRoleView[], separately: ReadonlyMap<string, boolean>): Member {
  const next: MemberRole[] = roles.map((role) => ({
    id: role.id,
    name: role.name,
    color: role.color,
    icon: role.icon,
    position: role.position,
    displaySeparately: role.displaySeparately ?? separately.get(role.id) ?? false,
  }));
  const display = displayRoleOf(next);
  return { ...member, roles: next, roleName: display?.name ?? null, roleColor: display?.color ?? null };
}

interface PresenceEntry {
  userId: string;
  channelId: string;
  status?: string;
  lastSeen: number;
}

interface ApiSnapshot {
  presences: PresenceEntry[];
}

const POLL_FALLBACK_MS = 15_000;
/** beta-review (S5): minimum gap between event-driven presence re-fetches. */
const PRESENCE_EVENT_REFETCH_MS = 5_000;

function deriveStatus(
  p: { channelId: string | null; lastSeen: number; status?: string },
  voiceChannelIds: Set<string>,
  now: number = Date.now()
): Member['status'] {
  // beta-review: honor "online status: nobody/friends" — the projection
  // returns status 'hidden' (and lastSeen 0) for those users.
  if (p.status === 'hidden') return 'offline';
  // beta-review: a member who picked "Invisible" sends status 'offline'
  // on every heartbeat; they must read as offline, not merely present.
  if (p.status === 'offline') return 'offline';
  if (now - p.lastSeen > 90_000) return 'offline';
  if (p.channelId && voiceChannelIds.has(p.channelId)) return 'in-voice';
  return 'online';
}

/** The dot color: the chosen status, or offline once the row is stale. */
function derivePresence(
  p: { lastSeen: number; status?: string },
  now: number = Date.now()
): PresenceStatus {
  if (p.status === 'hidden' || now - p.lastSeen > 90_000) return 'offline';
  return toPresenceStatus(p.status);
}

export function LobbyMembersClient({
  serverId,
  initialMembers,
  voiceChannelIds,
  currentUserId,
  bots = [],
  botSettingsHref = null,
}: {
  serverId: string;
  initialMembers: Member[];
  voiceChannelIds: string[];
  currentUserId: string | null;
  /** The server's enabled bots — their own group, always with the BOT badge. */
  bots?: LobbyBot[];
  /** The bot settings page, for viewers who may open it (else no link). */
  botSettingsHref?: string | null;
}) {
  const t = useT();
  // docs/PROFILES.md "Live updates": joins, departures, names, avatars and
  // roles arrive through the live rows; status stays this list's own.
  const liveMembers = useLiveMembers()?.members;
  const sourceMembers = liveMembers ?? initialMembers;
  const [allMembers, setMembers] = useState<Member[]>(sourceMembers);
  const profileCard = useProfileCard();
  // Someone kicked or banned through a profile card leaves the list at once;
  // a role change made in a card regroups them at once (Discord does too).
  const removed = profileCard?.removedUserIds;
  const roleUpdates = profileCard?.memberRoles;
  const separately = useMemo(() => {
    const known = new Map<string, boolean>();
    for (const member of sourceMembers) for (const role of member.roles ?? []) known.set(role.id, role.displaySeparately);
    return known;
  }, [sourceMembers]);
  const members = useMemo(() => {
    const present = removed && removed.size > 0 ? allMembers.filter((m) => !removed.has(m.id)) : allMembers;
    if (!roleUpdates || roleUpdates.size === 0) return present;
    return present.map((m) => {
      const roles = roleUpdates.get(m.id);
      return roles ? withRoles(m, roles, separately) : m;
    });
  }, [allMembers, removed, roleUpdates, separately]);
  const voiceChannelIdsRef = useRef(new Set(voiceChannelIds));
  voiceChannelIdsRef.current = new Set(voiceChannelIds);

  // The profile card lives in ProfileCardProvider (one for the lobby); the
  // bot popover stays here. Opening one closes the other.
  const openUserId = profileCard?.openUserId ?? null;
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const [openBotId, setOpenBotId] = useState<string | null>(null);
  const closeBotPopover = useCallback(() => setOpenBotId(null), []);

  // Over the chat on a narrow screen: focus goes in, Escape brings it back.
  const panel = useMembersPanel();
  const asideRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!panel.overlay) return;
    const before = document.activeElement as HTMLElement | null;
    asideRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      // A profile card opened from here closes first.
      if (event.key === 'Escape' && asideRef.current?.contains(document.activeElement)) closeMembersOverlay();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      before?.focus?.();
    };
  }, [panel.overlay]);

  // Polling fallback
  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/presence?serverId=${encodeURIComponent(serverId)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as ApiSnapshot;
      if (!data.presences) return;
      const now = Date.now();
      const presenceByUser = new Map<string, PresenceEntry>();
      for (const p of data.presences) presenceByUser.set(p.userId, p);
      setMembers((prev) =>
        prev
          .map((m) => {
            const p = presenceByUser.get(m.id);
            const status = p ? deriveStatus(p, voiceChannelIdsRef.current, now) : 'offline';
            const presence = p ? derivePresence(p, now) : 'offline';
            return { ...m, status, presence, grayscale: status === 'offline' || undefined };
          })
          .sort((a, b) => {
            const order: Record<Member['status'], number> = { 'in-voice': 0, online: 1, offline: 2 };
            return order[a.status] - order[b.status] || a.name.localeCompare(b.name);
          })
      );
    } catch { /* next poll retries */ }
  }, [serverId]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(refresh, POLL_FALLBACK_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  // New live rows: take everything but the status, which this list keeps
  // from the presence feed. Someone new starts offline until the next
  // presence read, asked for at once.
  const firstSource = useRef(sourceMembers);
  const shownRef = useRef(allMembers);
  shownRef.current = allMembers;
  useEffect(() => {
    if (firstSource.current === sourceMembers) return;
    firstSource.current = sourceMembers;
    const shownIds = new Set(shownRef.current.map((member) => member.id));
    const arrived = sourceMembers.some((member) => !shownIds.has(member.id));
    setMembers((previous) => {
      const known = new Map(previous.map((member) => [member.id, member]));
      return sourceMembers
        .map((member) => {
          const before = known.get(member.id);
          if (!before) return member;
          return { ...member, status: before.status, presence: before.presence, grayscale: before.grayscale, muted: before.muted };
        })
        .sort((a, b) => {
          const order: Record<Member['status'], number> = { 'in-voice': 0, online: 1, offline: 2 };
          return order[a.status] - order[b.status] || a.name.localeCompare(b.name);
        });
    });
    if (arrived) void refresh();
  }, [sourceMembers, refresh]);

  // WS presence subscribe. beta-review (S5): the event is a content-free
  // "presence changed" signal — re-fetch the per-viewer REST snapshot
  // (privacy, blocks and channel visibility applied server-side) instead
  // of reading any payload. Bursts coalesce into one trailing fetch at
  // most every PRESENCE_EVENT_REFETCH_MS.
  useEffect(() => {
    const topic = `presence:${serverId}` as const;
    const rc = getRealtimeClient();
    let timer: number | null = null;
    let lastFetchAt = 0;
    const unsubscribe = rc.subscribe(topic, () => {
      if (timer !== null) return;
      const wait = Math.max(0, lastFetchAt + PRESENCE_EVENT_REFETCH_MS - Date.now());
      timer = window.setTimeout(() => {
        timer = null;
        lastFetchAt = Date.now();
        void refresh();
      }, wait);
    });
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      unsubscribe();
    };
  }, [serverId, refresh]);

  const online = members.filter((m) => m.status === 'online' || m.status === 'in-voice');
  const offline = members.filter((m) => m.status === 'offline');
  const groupedUserIds = new Set<string>();
  const roleGroups = Array.from(
    online.reduce((groups, member) => {
      const role = [...(member.roles ?? [])]
        .filter((item) => item.name !== '@everyone' && item.displaySeparately)
        .sort((a, b) => b.position - a.position)[0];
      if (!role) return groups;
      groupedUserIds.add(member.id);
      const current = groups.get(role.id) ?? { role, members: [] as Member[] };
      current.members.push(member);
      groups.set(role.id, current);
      return groups;
    }, new Map<string, { role: NonNullable<Member['roles']>[number]; members: Member[] }>()).values()
  ).sort((a, b) => b.role.position - a.role.position);
  const ungroupedOnline = online.filter((member) => !groupedUserIds.has(member.id));

  function openPopover(m: Member, anchor: HTMLElement) {
    setOpenBotId(null);
    profileCard?.openProfile({
      userId: m.id,
      anchor,
      // The status the member CHOSE (idle, do not disturb…), live from this
      // list — not the voice state, which the card shows on its own.
      seed: {
        displayName: m.name,
        presence: m.status === 'offline' ? 'offline' : (m.presence ?? 'online'),
        inVoice: m.status === 'in-voice',
      },
    });
  }

  function toggleBotPopover(bot: LobbyBot, rect: DOMRect) {
    profileCard?.closeProfile();
    setAnchorRect(rect);
    setOpenBotId((current) => (current === bot.id ? null : bot.id));
  }
  const openBot = bots.find((b) => b.id === openBotId);

  return (
    <>
      {panel.overlay ? (
        <div className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={closeMembersOverlay} aria-hidden data-testid="members-backdrop" />
      ) : null}
      <aside
        ref={asideRef}
        tabIndex={-1}
        aria-label={t('lobby.members.title')}
        className={`h-full w-[260px] flex-shrink-0 flex-col overflow-y-auto border-l border-border-subtle bg-surface-dim px-2 py-4 outline-none lg:static lg:z-20 lg:w-[240px] lg:shadow-none ${
          panel.overlay ? 'fixed inset-y-0 right-0 z-50 flex shadow-2xl' : 'hidden'
        } ${panel.docked ? 'lg:flex' : 'lg:hidden'}`}
        data-members-panel
      >
        {members.length === 0 ? (
          <p className="px-2 text-[12px] text-text-secondary italic">{t('lobby.roster.empty')}</p>
        ) : null}
        <div className="space-y-5">
          {roleGroups.map(({ role, members: roleMembers }) => (
            <MemberSection key={role.id} label={`${role.name} - ${roleMembers.length}`} members={roleMembers} roleColor={role.color} roleIcon={role.icon} currentUserId={currentUserId} openUserId={openUserId} onOpen={openPopover} />
          ))}
          <MemberSection label={t('lobby.roster.onlineGroup', { count: ungroupedOnline.length })} members={ungroupedOnline} currentUserId={currentUserId} openUserId={openUserId} onOpen={openPopover} />
          <BotSection bots={bots} openBotId={openBotId} onToggle={toggleBotPopover} />
          <MemberSection label={t('lobby.roster.offlineGroup', { count: offline.length })} members={offline} dimmed currentUserId={currentUserId} openUserId={openUserId} onOpen={openPopover} />
        </div>
      </aside>
      {openBot ? (
        <BotProfilePopover bot={openBot} anchorRect={anchorRect} onClose={closeBotPopover} settingsHref={botSettingsHref} />
      ) : null}
    </>
  );
}

/**
 * A group heading, sized like the sidebar's channel groups. The sizes are
 * explicit: `font-label-*` only names a font family, so on its own it left
 * these headings (and the names) at the page's 16px.
 */
function GroupHeading({ label, roleColor, roleIcon }: { label: string; roleColor?: string | null; roleIcon?: string | null }) {
  return (
    <h3 className="mb-1 flex min-w-0 items-center gap-1.5 px-2 text-[12px] font-semibold leading-4 text-text-secondary">
      {roleIcon ? <span className="material-symbols-outlined text-[14px]" style={{ color: roleColor ?? undefined }} aria-hidden>{roleIcon}</span> : null}
      <span className="truncate" style={{ color: roleColor ?? undefined }}>{label}</span>
    </h3>
  );
}

/** The server's bots: robot avatar, name and the BOT badge; click for the bot profile. */
function BotSection({
  bots,
  openBotId,
  onToggle,
}: {
  bots: LobbyBot[];
  openBotId: string | null;
  onToggle: (bot: LobbyBot, rect: DOMRect) => void;
}) {
  const t = useT();
  if (bots.length === 0) return null;
  return (
    <section data-testid="members-bots">
      <GroupHeading label={t('lobbyMain.bots.group', { count: bots.length })} />
      <ul className="space-y-px">
        {bots.map((bot) => (
          <li key={bot.id}>
            <button
              type="button"
              data-user-popover-anchor
              aria-expanded={openBotId === bot.id}
              onClick={(event) => {
                event.stopPropagation();
                onToggle(bot, event.currentTarget.getBoundingClientRect());
              }}
              className={`group flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-[5px] text-left [.lf-density-compact_&]:py-0.5 transition-colors hover:bg-surface-container/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${openBotId === bot.id ? 'bg-surface-container/60' : ''}`}
            >
              <BotAvatar size="sm" />
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium leading-5 text-text-secondary transition-colors group-hover:text-text-primary">{bot.name}</span>
              <BotBadge />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MemberSection({
  label,
  members,
  dimmed,
  roleColor,
  roleIcon,
  currentUserId,
  openUserId,
  onOpen,
}: {
  label: string;
  members: Member[];
  dimmed?: boolean;
  roleColor?: string | null;
  roleIcon?: string | null;
  currentUserId: string | null;
  openUserId: string | null;
  onOpen: (m: Member, anchor: HTMLElement) => void;
}) {
  if (members.length === 0) return null;
  // Offline rows are dimmed by their avatar and status dot only: an
  // opacity on the list or the row took the text with it, down to 3.2:1.
  // Text keeps a themed token that clears 4.5:1 on this panel in every
  // theme (text-secondary; text-muted is only 4.05:1 on the light theme).
  return (
    <section>
      <GroupHeading label={label} roleColor={roleColor} roleIcon={roleIcon} />
      <ul className="space-y-px">
        {members.map((m) => (
          <MemberRow
            key={m.id}
            member={m}
            dimmed={dimmed}
            currentUserId={currentUserId}
            isOpen={openUserId === m.id}
            onOpen={(anchor) => onOpen(m, anchor)}
          />
        ))}
      </ul>
    </section>
  );
}

function MemberRow({
  member,
  dimmed,
  currentUserId,
  isOpen,
  onOpen,
}: {
  member: Member;
  /** In the offline group: fade the avatar and status dot, never the text. */
  dimmed?: boolean;
  currentUserId: string | null;
  isOpen: boolean;
  onOpen: (anchor: HTMLElement) => void;
}) {
  const t = useT();
  const roleColor = member.roleColor || undefined;

  function handleClick(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    // The provider decides: this row again closes the card, a card opened
    // for this member elsewhere moves here, anyone else's switches.
    onOpen(e.currentTarget);
  }

  // Their custom status under the name while they are around; a guest
  // says so on the same line.
  const statusLine = member.status !== 'offline' ? member.statusText?.trim() || null : null;

  return (
    <li>
      <div
        className={`group flex items-center gap-0.5 rounded-md pr-1 transition-colors hover:bg-surface-container/60 ${isOpen ? 'bg-surface-container/60' : ''}`}
        data-member-row
      >
        <button
          type="button"
          data-user-popover-anchor
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          onClick={handleClick}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-[5px] text-left [.lf-density-compact_&]:py-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <div className={dimmed ? 'relative size-8 flex-shrink-0 opacity-50' : 'relative size-8 flex-shrink-0'} data-member-avatar>
            <Avatar
              userId={member.id}
              name={member.name}
              avatarUrl={member.avatarUrl}
              locale={t.locale}
              size={32}
            />
            {member.status !== 'offline' ? (
              <span
                className={`absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full border-[3px] border-surface-dim ${PRESENCE_DOT_CLASS[member.presence ?? 'online']}`}
                aria-label={t(PRESENCE_LABEL_KEYS[member.presence ?? 'online'])}
              />
            ) : (
              <span className="absolute -bottom-0.5 -right-0.5 grid size-3.5 place-items-center rounded-full border-[3px] border-surface-dim bg-surface-container" aria-label={t('lobby.roster.offlineStatus')}><span className="size-1 rounded-full bg-text-muted" /></span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1">
              <span
                className="truncate text-[14px] font-medium leading-5 text-text-secondary transition-colors group-hover:text-text-primary"
                style={roleColor ? { color: roleColor } : undefined}
              >
                {member.name}
              </span>
              {member.status === 'in-voice' ? (
                <VoiceStatusIcon icon="volume_up" label={t('shell.profile.status.inVoice')} className="text-[14px] text-text-secondary" />
              ) : null}
            </div>
            {statusLine || member.isGuest ? (
              <div className="flex min-w-0 items-center gap-1 text-[12px] leading-4 text-text-secondary">
                {member.isGuest ? <span className="flex-none text-text-secondary">{t('lobby.roster.guest')}</span> : null}
                {member.isGuest && statusLine ? <span aria-hidden>·</span> : null}
                {statusLine ? <span className="truncate" title={statusLine}>{statusLine}</span> : null}
              </div>
            ) : null}
          </div>
        </button>
        {member.muted ? (
          <VoiceStatusIcon icon="mic_off" label={t('lobby.voice.muted')} className="text-[16px] text-text-secondary" />
        ) : null}
        <MemberBlockButton userId={member.id} isSelf={member.id === currentUserId} />
      </div>
    </li>
  );
}
