/**
 * A community's settings page (`/servers/{id}`) — on the official hub, the
 * one its own managers use.
 *
 * What it shows (M15.3 — server-home MVP):
 *   - Server header (name, owner)
 *   - Channel list, with a "Join voice" deep link for voice channels
 *   - Member list with kick controls (Kick Members)
 *   - Apps, access policy and bots (Manage Community)
 *   - Invites (Create Invite), roles (read-only), audit log (View Audit Log)
 *
 * The page (`./page.tsx`) lets in only Manage Community holders and hands
 * over what else the viewer may do (`viewer.can`), so a tab or control the
 * viewer could only be refused is not drawn. Data loads client-side via
 * the existing M11-M14 APIs, which recheck every action.
 *
 * Voice deep-link uses /room/{channelId}?serverId={id}&channelId={id};
 * the room page then connects to LiveKit and posts the 5s presence
 * heartbeat. This page itself doesn't open the mic — it only renders
 * the affordance.
 */
'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import { Button, IconButton } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field, Radio, Select, Switch, SwitchRow } from '@/components/ui/Controls';
import { Badge, EmptyState, Notice, Section, type Tone } from '@/components/ui/Page';
import { FOCUS_RING, hintClass, labelClass, pageTitleClass } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import { SCROLL_REGION_FOCUS_CLASS } from '@/lib/scroll-region';
import type { Translator } from '@/lib/i18n/core';
import SettingsModalFrame from '../../SettingsModalFrame';
import { auditActionLabelKey } from '@/lib/audit-action-labels';
import { pluginSummary } from '@/lib/plugin-catalog-text';
import { relativeTime } from '@/lib/relative-time';
import { PollRolesPicker } from './PollRolesPicker';
import { RESTRICTED_ACTION_KEYS } from '@/components/email-verification/email-status';
import { handleEmailUnverified } from '@/components/email-verification/email-status-store';
import { adminRefusalText } from '@/lib/profile-action-errors';
import { CHANNEL_TYPE, ChannelDialog, VOICE_TYPES, type RoleBrief } from '../../admin/settings/channels/ChannelDialog';

type Channel = {
  id: string;
  serverId: string;
  name: string;
  type: 'text' | 'voice' | 'activity' | 'announcement' | 'stage';
  position: number;
  topic: string | null;
};

type Member = {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  isOwner: boolean;
  /** The display role (the highest other than @everyone), or null. */
  roleId: string | null;
  /** Every role the member holds. */
  roleIds?: string[];
};

type Role = {
  id: string;
  name: string;
  color: string | null;
  position: number;
  permissions: string[];
};

type Invite = {
  id: string;
  code: string;
  createdBy: string;
  maxUses: number | null;
  currentUses: number;
  expiresAt: string | null;
  createdAt: string;
};

type AuditLog = {
  id: string;
  actorUserId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

type ServerApp = {
  id: string;
  name: string;
  version: string;
  type: string;
  catalog: {
    summary?: string;
    publisher?: string;
    trustLevel?: string;
    playerConfig?: {
      minPlayers?: number;
      maxPlayers?: number;
      defaultMaxPlayers?: number;
      supportsSpectators?: boolean;
      supportsQueue?: boolean;
      overflowPolicy?: string;
    };
    tags?: string[];
  } | null;
  installed: boolean;
  enabled: boolean;
  settings: {
    allowedChannelIds?: string[];
    allowedRoleIds?: string[];
    /** Stored and sent back untouched: no game reads these two yet, so they have no control. */
    defaultMaxPlayers?: number;
    overflowPolicy?: 'spectator' | 'queue' | 'split' | 'reject';
    /** Where the app's chat posts go (a text or announcement channel); unset: nowhere. */
    chatChannelId?: string | null;
  };
  /** Host effects the app may use: `chat` means it can post app messages. */
  effectPermissions?: string[];
  installedAt: string | null;
};

type AccessPolicy = {
  joinPolicy: 'invite_only' | 'public_with_approval' | 'public_self_register' | 'guest_allowed';
  externalIdentity: 'off' | 'allow_lobbyforge' | 'require_lobbyforge_for_registry';
  localAccount: 'allow_local_email_password' | 'existing_local_users_only' | 'guest_only_invites';
  accountLinking: 'allow_link' | 'auto_create_from_lobbyforge' | 'require_admin_approval_first_join';
  requireApprovalForFirstJoin: boolean;
  updatedAt: string | null;
};

type Bot = {
  id: string;
  serverId: string;
  name: string;
  type: string;
  permissions: string[];
  enabled: boolean;
  createdAt: string;
  tokenConfigured: boolean;
  trustLevel: 'official' | 'verified' | 'unverified' | string;
};

type Server = {
  id: string;
  name: string;
  ownerUserId: string;
};

export type Tab = 'overview' | 'apps' | 'access' | 'bots' | 'roles' | 'invites' | 'audit';

/** The viewer, as the page's guard resolved them (`requireServerSettings`). */
export interface ServerSettingsViewer {
  userId: string;
  isOwner: boolean;
  can: {
    manageChannels: boolean;
    kickMembers: boolean;
    createInvite: boolean;
    viewAuditLog: boolean;
    manageRoles: boolean;
  };
}

const TAB_META: Record<Tab, { labelKey: string; icon: string }> = {
  overview: { labelKey: 'hub.servers.tab.overview', icon: 'dashboard' },
  apps: { labelKey: 'hub.servers.tab.apps', icon: 'stadia_controller' },
  access: { labelKey: 'hub.servers.tab.access', icon: 'shield_lock' },
  bots: { labelKey: 'hub.servers.tab.bots', icon: 'smart_toy' },
  roles: { labelKey: 'hub.servers.tab.roles', icon: 'shield' },
  invites: { labelKey: 'hub.servers.tab.invites', icon: 'person_add' },
  audit: { labelKey: 'hub.servers.tab.audit', icon: 'history' },
};

const TAB_INTRO_KEYS: Partial<Record<Tab, string>> = {
  apps: 'hub.servers.apps.intro',
  access: 'hub.servers.access.intro',
  bots: 'hub.servers.bots.intro',
  roles: 'hub.servers.roles.intro',
  invites: 'hub.servers.invites.intro',
  audit: 'hub.servers.audit.intro',
};

/** Permission codes with a human label (`hub.servers.permission.<code>`). */
const KNOWN_PERMISSIONS = new Set([
  'administrator',
  'manage_server',
  'manage_channels',
  'manage_roles',
  'kick_members',
  'ban_members',
  'moderate_members',
  'create_invite',
  'send_messages',
  'read_message_history',
  'mention_everyone',
  'manage_messages',
  'add_reactions',
  'connect_voice',
  'speak',
  'stream',
  'mute_members',
  'deafen_members',
  'view_audit_log',
  'start_activity',
  'create_polls',
]);

function permissionLabel(t: Translator, code: string): string {
  return KNOWN_PERMISSIONS.has(code) ? t(`hub.servers.permission.${code}`) : code;
}

/** Plugin and bot trust levels are codes; show the word players see. */
function trustLabel(t: Translator, level: string): string {
  if (level === 'official') return t('hub.trust.official');
  if (level === 'verified' || level === 'verified-community') return t('hub.trust.verified');
  if (level === 'unverified') return t('hub.trust.unverified');
  return level;
}

const VALID_TABS: Tab[] = ['overview', 'apps', 'access', 'bots', 'roles', 'invites', 'audit'];

/** The tabs this viewer may open: Invites needs Create Invite, Audit log View Audit Log. */
export function visibleTabs(can: ServerSettingsViewer['can']): Tab[] {
  return VALID_TABS.filter(
    (tab) => (tab !== 'invites' || can.createInvite) && (tab !== 'audit' || can.viewAuditLog)
  );
}

/** EMAIL.md §4.2: the action needs a verified email — callers say so in words. */
class EmailUnverifiedError extends Error {}

/** The server said no; `detail` is its answer. */
class RefusedError extends Error {
  constructor(readonly detail: unknown) {
    super('refused');
  }
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...init });
  if (!res.ok) {
    const detail: unknown = await res.json().catch(() => ({}));
    if (handleEmailUnverified(res.status, detail)) throw new EmailUnverifiedError('email_unverified');
    throw new RefusedError(detail);
  }
  return (await res.json()) as T;
}

/** A failed request in words: what was refused and why, or that the server could not be reached. */
function errorText(t: Translator, err: unknown, fallbackKey: string): string {
  return err instanceof RefusedError ? adminRefusalText(t, err.detail, t(fallbackKey)) : t('shell.profile.error.network');
}

export default function ServerSettingsClient({
  serverId,
  viewer,
  initialTab,
}: {
  serverId: string;
  viewer: ServerSettingsViewer;
  initialTab: Tab;
}) {
  const t = useT();
  const tabHeadingId = useId();
  const tabs = useMemo(() => visibleTabs(viewer.can), [viewer.can]);
  const [tab, setTab] = useState<Tab>(tabs.includes(initialTab) ? initialTab : 'overview');
  const [loadFailed, setLoadFailed] = useState(false);
  const [server, setServer] = useState<Server | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [apps, setApps] = useState<ServerApp[]>([]);
  const [accessPolicy, setAccessPolicy] = useState<AccessPolicy | null>(null);
  const [bots, setBots] = useState<Bot[]>([]);
  const canCreateInvite = viewer.can.createInvite;

  const reload = useCallback(async () => {
    setLoadFailed(false);
    try {
      const [serverData, channelsData, membersData, peopleData, rolesData, invitesData, appsData, accessData, botsData] = await Promise.all([
        jsonFetch<{ server: Server }>(`/api/servers/${serverId}`),
        jsonFetch<{ channels: Channel[] }>(`/api/servers/${serverId}/channels`),
        jsonFetch<{ members: Array<Omit<Member, 'displayName' | 'avatarUrl'>> }>(`/api/servers/${serverId}/members`),
        // The list above carries ids and roles only; names and photos live here.
        jsonFetch<{ members: Array<{ id: string; name: string; avatarUrl: string | null }> }>(`/api/servers/${serverId}/lobby-members`),
        jsonFetch<{ roles: Role[] }>(`/api/servers/${serverId}/roles`),
        // The invites route refuses anyone without Create Invite.
        canCreateInvite
          ? jsonFetch<{ invites: Invite[] }>(`/api/servers/${serverId}/invites`)
          : Promise.resolve({ invites: [] as Invite[] }),
        jsonFetch<{ apps: ServerApp[] }>(`/api/servers/${serverId}/apps`),
        jsonFetch<{ accessPolicy: AccessPolicy }>(`/api/servers/${serverId}/access-policy`),
        jsonFetch<{ bots: Bot[] }>(`/api/servers/${serverId}/bots`),
      ]);
      setServer(serverData.server);
      setChannels(channelsData.channels);
      const people = new Map(peopleData.members.map((person) => [person.id, person]));
      setMembers(
        // Whoever is missing there has a deleted account.
        membersData.members.flatMap((member) => {
          const person = people.get(member.userId);
          return person ? [{ ...member, displayName: person.name, avatarUrl: person.avatarUrl }] : [];
        })
      );
      setRoles(rolesData.roles);
      setInvites(invitesData.invites);
      setApps(appsData.apps);
      setAccessPolicy(accessData.accessPolicy);
      setBots(botsData.bots);
    } catch {
      setLoadFailed(true);
      return;
    }
    if (tab === 'audit') {
      try {
        const data = await jsonFetch<{ auditLogs: AuditLog[] }>(
          `/api/servers/${serverId}/audit-logs`
        );
        setAuditLogs(data.auditLogs);
      } catch {
        setLoadFailed(true);
      }
    }
  }, [serverId, tab, canCreateInvite]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const sortedChannels = useMemo(
    () => [...channels].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
    [channels]
  );
  const sortedRoles = useMemo(
    () => [...roles].sort((a, b) => a.position - b.position),
    [roles]
  );

  if (loadFailed && !server) {
    return (
      <SettingsModalFrame label={t('hub.servers.errorLabel')}>
        <div className="grid h-dvh place-items-center bg-background p-6">
          <div className="grid max-w-md justify-items-center gap-4 text-center">
            <h1 className={pageTitleClass}>{t('hub.servers.unavailable')}</h1>
            <Button onClick={() => void reload()}>{t('hub.servers.retry')}</Button>
          </div>
        </div>
      </SettingsModalFrame>
    );
  }

  return (
    <SettingsModalFrame label={t('hub.servers.frameLabel', { name: server?.name ?? t('hub.servers.fallbackName') })}>
    <div className="flex h-dvh flex-col overflow-hidden bg-background md:flex-row">
      <aside className="flex-none border-b border-border-subtle bg-surface md:w-64 md:border-b-0 md:border-r">
        <header className="flex h-14 items-center px-5 pr-16 md:pr-5">
          <h1 className="truncate text-[0.9375rem] font-semibold text-text-primary">{server?.name ?? t('hub.servers.fallbackName')}</h1>
        </header>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2 md:block md:pb-3" aria-label={t('hub.servers.navLabel')}>
          {tabs.map((id) => (
            <button
              key={id}
              type="button"
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
              className={`flex h-9 min-w-max items-center gap-2.5 rounded-md px-2.5 text-left text-sm font-medium transition-colors duration-150 md:w-full [@media(pointer:coarse)]:h-10 ${
                tab === id
                  ? 'bg-surface-container-high text-text-primary'
                  : 'text-text-secondary hover:bg-surface-container hover:text-text-primary'
              } ${FOCUS_RING}`}
            >
              <span className={`material-symbols-outlined text-[20px] ${tab === id ? 'text-primary' : 'text-text-muted'}`} aria-hidden>
                {TAB_META[id].icon}
              </span>
              {t(TAB_META[id].labelKey)}
            </button>
          ))}
        </nav>
      </aside>

      {/* Focusable scroll region, named by the open tab's heading (see
          SCROLL_REGION_FOCUS_CLASS). */}
      <div
        role="region"
        tabIndex={0}
        aria-labelledby={tabHeadingId}
        className={`min-h-0 min-w-0 flex-1 overflow-y-auto px-5 pb-16 pt-6 md:px-10 md:pt-10 ${SCROLL_REGION_FOCUS_CLASS}`}
      >
        <div className="mx-auto w-full max-w-4xl">
          <header className="mb-8 pr-12 xl:pr-0">
            <h2 id={tabHeadingId} className={`text-balance ${pageTitleClass}`}>{t(TAB_META[tab].labelKey)}</h2>
            {TAB_INTRO_KEYS[tab] ? (
              <p className="mt-1 max-w-2xl text-pretty text-sm leading-6 text-text-secondary">{t(TAB_INTRO_KEYS[tab]!)}</p>
            ) : null}
          </header>
          {loadFailed ? (
            <Notice tone="danger" role="alert" className="mb-6">
              {t('hub.servers.reloadFailed')}
            </Notice>
          ) : null}

      {!server ? (
        <p role="status" className="text-sm text-text-secondary">{t('hub.servers.access.loading')}</p>
      ) : tab === 'overview' ? (
        <Overview
          channels={sortedChannels}
          members={members}
          roles={roles}
          serverId={serverId}
          meUid={viewer.userId}
          canManageChannels={viewer.can.manageChannels}
          canKickMembers={viewer.can.kickMembers}
          onChanged={reload}
        />
      ) : tab === 'apps' ? (
        <AppsPanel
          apps={apps}
          channels={sortedChannels}
          serverId={serverId}
          roles={sortedRoles}
          canManageRoles={viewer.isOwner || viewer.can.manageRoles}
          onChanged={reload}
        />
      ) : tab === 'access' ? (
        <AccessPanel
          policy={accessPolicy}
          serverId={serverId}
          onChanged={reload}
        />
      ) : tab === 'bots' ? (
        <BotsPanel bots={bots} />
      ) : tab === 'roles' ? (
        <RolesPanel roles={sortedRoles} members={members} />
      ) : tab === 'invites' ? (
        <InvitesPanel
          invites={invites}
          serverId={serverId}
          onChanged={reload}
        />
      ) : (
        <AuditPanel logs={auditLogs} members={members} />
      )}
        </div>
      </div>
    </div>
    </SettingsModalFrame>
  );
}

const listClass = 'divide-y divide-border-subtle';

/** What a panel says after a change: the result, or why it did not happen. */
type Message = { tone: Tone; text: string } | null;

function MessageLine({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <Notice tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'} className="mb-6 break-words">
      {message.text}
    </Notice>
  );
}

function Overview({
  channels,
  members,
  roles,
  serverId,
  meUid,
  canManageChannels,
  canKickMembers,
  onChanged,
}: {
  channels: Channel[];
  members: Member[];
  roles: RoleBrief[];
  serverId: string;
  meUid: string;
  /** Manage Channels: Add channel. */
  canManageChannels: boolean;
  /** Kick Members: Kick, on everyone but the owner and the viewer. */
  canKickMembers: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useT();
  const [creating, setCreating] = useState(false);
  const [kicking, setKicking] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function kick(member: Member) {
    setBusy(true);
    setMessage(null);
    try {
      await jsonFetch(`/api/servers/${serverId}/members/${member.userId}`, { method: 'DELETE' });
      await onChanged();
    } catch (err) {
      setMessage({ tone: 'danger', text: errorText(t, err, 'hub.servers.members.kickFailed') });
    } finally {
      setBusy(false);
      setKicking(null);
    }
  }

  return (
    <>
      <MessageLine message={message} />
      <Section
        title={t('hub.servers.channels.title')}
        description={t('hub.servers.channels.count', { count: channels.length })}
        actions={
          canManageChannels ? (
            <Button size="sm" icon="add" onClick={() => setCreating(true)}>
              {t('hub.servers.channels.add')}
            </Button>
          ) : null
        }
      >
        {channels.length === 0 ? (
          <EmptyState icon="forum" title={t('hub.servers.channels.empty')} />
        ) : (
          <ul className={listClass}>
            {channels.map((channel) => (
              <li key={channel.id} className="flex min-h-12 items-center gap-3 py-2">
                <span className="material-symbols-outlined text-[20px] text-text-muted" aria-hidden>
                  {CHANNEL_TYPE[channel.type].icon}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary">{channel.name}</span>
                {VOICE_TYPES.has(channel.type) ? (
                  <a
                    href={`/room/${channel.id}?serverId=${serverId}&channelId=${channel.id}`}
                    className={`rounded-md px-2 py-1 text-[0.8125rem] font-medium text-primary hover:bg-surface-container ${FOCUS_RING}`}
                  >
                    {t('hub.servers.channels.joinVoice')}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t('hub.servers.members.title')} description={t('hub.servers.members.count', { count: members.length })}>
        {members.length === 0 ? (
          <EmptyState icon="group" title={t('hub.servers.members.empty')} />
        ) : (
          <ul className={listClass}>
            {members.map((member) => (
              <li key={member.userId} className="flex min-h-14 items-center gap-3 py-2">
                <Avatar userId={member.userId} name={member.displayName} avatarUrl={member.avatarUrl} locale={t.locale} size={32} />
                <span className="min-w-0 truncate text-sm font-medium text-text-primary">{member.displayName}</span>
                {member.isOwner ? <Badge icon="star">{t('hub.servers.members.owner')}</Badge> : null}
                {canKickMembers && !member.isOwner && member.userId !== meUid ? (
                  <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setKicking(member)}>
                    {t('hub.servers.members.kick')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {creating ? (
        <ChannelDialog
          base={`/api/servers/${serverId}/channels`}
          channel={null}
          roles={roles.filter((role) => role.name !== '@everyone')}
          onDone={async (key, name) => {
            await onChanged();
            setCreating(false);
            setMessage({ tone: 'success', text: t(key, { name }) });
          }}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {kicking ? (
        <ConfirmDialog
          title={t('hub.servers.members.kickConfirm', { name: kicking.displayName })}
          confirmLabel={t('hub.servers.members.kick')}
          busy={busy}
          onConfirm={() => void kick(kicking)}
          onClose={() => setKicking(null)}
        >
          {t('hub.servers.members.kickBody')}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** Every viewer here holds Manage Community, which is what the apps route needs. */
function AppsPanel({
  apps,
  channels,
  serverId,
  roles,
  canManageRoles,
  onChanged,
}: {
  apps: ServerApp[];
  /** For "App messages go to": games run in voice channels, which have no chat. */
  channels: Channel[];
  serverId: string;
  roles: Role[];
  canManageRoles: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useT();
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ServerApp | null>(null);
  const [message, setMessage] = useState<Message>(null);

  async function change(pluginId: string, init: RequestInit, failedKey: string) {
    setBusyPluginId(pluginId);
    setMessage(null);
    try {
      await jsonFetch(`/api/servers/${serverId}/apps`, { headers: { 'Content-Type': 'application/json' }, ...init });
      await onChanged();
    } catch (err) {
      setMessage({ tone: 'danger', text: errorText(t, err, failedKey) });
    } finally {
      setBusyPluginId(null);
      setRemoving(null);
    }
  }

  const save = (pluginId: string, patch: Partial<Pick<ServerApp, 'enabled' | 'settings'>>) =>
    change(pluginId, { method: 'POST', body: JSON.stringify({ pluginId, ...patch }) }, 'hub.servers.apps.updateFailed');

  const chatChannels = channels.filter((c) => c.type === 'text' || c.type === 'announcement');

  return (
    <>
      <MessageLine message={message} />
      {apps.length === 0 ? <EmptyState icon="stadia_controller" title={t('hub.servers.apps.empty')} /> : null}
      <ul className={`${listClass} border-t border-border-subtle`}>
        {apps.map((app) => {
          const summary = pluginSummary(app.id, t.locale, app.catalog?.summary ?? null);
          const settings = app.settings ?? {};
          const disabled = busyPluginId === app.id;
          const trust = app.catalog?.trustLevel;
          return (
            <li key={app.id} className="py-4">
              <div className="flex items-start gap-4">
                <div className="min-w-0 flex-1">
                  <h3 className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold leading-6 text-text-primary">
                    {app.name}
                    {trust ? <Badge tone={trust === 'unverified' ? 'warning' : 'neutral'}>{trustLabel(t, trust)}</Badge> : null}
                  </h3>
                  {summary ? <p className="mt-0.5 max-w-2xl text-pretty text-sm leading-6 text-text-secondary">{summary}</p> : null}
                  <p className={`mt-0.5 ${hintClass}`}>{t('admin.apps.version', { version: app.version })}</p>
                </div>
                <div className="flex flex-none items-center gap-3">
                  {app.installed ? (
                    <>
                      <IconButton
                        icon="delete"
                        danger
                        label={t('admin.apps.removeNamed', { name: app.name })}
                        disabled={disabled}
                        onClick={() => setRemoving(app)}
                      />
                      <Switch
                        label={t('admin.apps.enableNamed', { name: app.name })}
                        checked={app.enabled}
                        disabled={disabled}
                        onChange={(enabled) => void save(app.id, { enabled, settings })}
                      />
                    </>
                  ) : (
                    <Button
                      size="sm"
                      disabled={disabled}
                      aria-label={t('admin.apps.installNamed', { name: app.name })}
                      onClick={() => void save(app.id, { enabled: true, settings: {} })}
                    >
                      {t('hub.servers.apps.install')}
                    </Button>
                  )}
                </div>
              </div>
              {app.installed && app.effectPermissions?.includes('chat') ? (
                <ChatChannelField
                  channels={chatChannels}
                  value={settings.chatChannelId ?? ''}
                  disabled={disabled}
                  onChange={(id) => void save(app.id, { settings: { ...settings, chatChannelId: id || null } })}
                />
              ) : null}
              {/* Chat polls don't need the Poll app installed; who may create them lives on its card. */}
              {app.id === 'poll' ? (
                <PollRolesPicker serverId={serverId} roles={roles} canManageRoles={canManageRoles} onChanged={onChanged} />
              ) : null}
            </li>
          );
        })}
      </ul>
      {removing ? (
        <ConfirmDialog
          title={t('admin.apps.confirmRemove', { name: removing.name })}
          confirmLabel={t('hub.servers.apps.uninstall')}
          busy={busyPluginId !== null}
          onConfirm={() =>
            void change(
              removing.id,
              { method: 'DELETE', body: JSON.stringify({ pluginId: removing.id }) },
              'hub.servers.apps.uninstallFailed'
            )
          }
          onClose={() => setRemoving(null)}
        >
          {t('admin.apps.confirmRemoveBody')}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function ChatChannelField({
  channels,
  value,
  disabled,
  onChange,
}: {
  channels: Channel[];
  value: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const t = useT();
  return (
    <div className="mt-3 max-w-md">
      <Field label={t('hub.servers.apps.chatChannel')} hint={t('hub.servers.apps.chatChannel.hint')}>
        {(ids) => (
          <Select {...ids} data-app-chat-channel value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
            <option value="">{t('hub.servers.apps.chatChannel.none')}</option>
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>
                #{channel.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </div>
  );
}

/** Any of the three stored ways to hold newcomers for a moderator (packages/db accessPolicyRequiresApproval). */
export function policyNeedsApproval(policy: AccessPolicy): boolean {
  return (
    policy.requireApprovalForFirstJoin ||
    policy.joinPolicy === 'public_with_approval' ||
    policy.accountLinking === 'require_admin_approval_first_join'
  );
}

/**
 * The same policy with approval turned on or off. Three stored fields mean
 * "approval"; only one is written here, and the other two stop asking for it.
 */
export function withApproval(policy: AccessPolicy, on: boolean): AccessPolicy {
  return {
    ...policy,
    requireApprovalForFirstJoin: on,
    joinPolicy: policy.joinPolicy === 'public_with_approval' ? 'public_self_register' : policy.joinPolicy,
    accountLinking: policy.accountLinking === 'require_admin_approval_first_join' ? 'allow_link' : policy.accountLinking,
  };
}

type SignUp = 'open' | 'invite' | 'closed';

/** Who the saved policy lets create an account (serverPolicyRegistrationRefusal). */
export function signUpOf(policy: AccessPolicy): SignUp {
  if (policy.localAccount !== 'allow_local_email_password') return 'closed';
  return policy.joinPolicy === 'public_self_register' || policy.joinPolicy === 'public_with_approval' ? 'open' : 'invite';
}

export function withSignUp(policy: AccessPolicy, signUp: SignUp): AccessPolicy {
  if (signUp === signUpOf(policy)) return policy;
  const approval = policyNeedsApproval(policy);
  const next: AccessPolicy = {
    ...policy,
    localAccount: signUp === 'closed' ? 'existing_local_users_only' : 'allow_local_email_password',
    joinPolicy: signUp === 'open' ? 'public_self_register' : signUp === 'invite' ? 'invite_only' : policy.joinPolicy,
  };
  return approval ? withApproval(next, true) : next;
}

/**
 * Who may come in. Every viewer here holds Manage Community, which is what
 * the access-policy PATCH needs. The stored policy has more fields than the
 * server acts on; only what it acts on is offered.
 */
function AccessPanel({
  policy,
  serverId,
  onChanged,
}: {
  policy: AccessPolicy | null;
  serverId: string;
  onChanged: () => Promise<void>;
}) {
  const t = useT();
  const name = useId();
  const [draft, setDraft] = useState<AccessPolicy | null>(policy);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  useEffect(() => {
    setDraft(policy);
  }, [policy]);

  if (!draft) return <p className="text-sm text-text-muted">{t('hub.servers.access.loading')}</p>;

  async function save(next: AccessPolicy) {
    setBusy(true);
    setMessage(null);
    try {
      await jsonFetch(`/api/servers/${serverId}/access-policy`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          joinPolicy: next.joinPolicy,
          externalIdentity: next.externalIdentity,
          localAccount: next.localAccount,
          accountLinking: next.accountLinking,
          requireApprovalForFirstJoin: next.requireApprovalForFirstJoin,
        }),
      });
      await onChanged();
      setMessage({ tone: 'success', text: t('hub.servers.access.saved') });
    } catch (err) {
      setMessage({ tone: 'danger', text: errorText(t, err, 'hub.servers.access.saveFailed') });
    } finally {
      setBusy(false);
    }
  }

  const edit = (next: AccessPolicy) => {
    setDraft(next);
    setMessage(null);
  };
  const signUp = signUpOf(draft);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save(draft);
      }}
    >
      <MessageLine message={message} />
      <fieldset disabled={busy} className="min-w-0">
        <legend className={labelClass}>{t('hub.servers.access.signUp.label')}</legend>
        {(['open', 'invite', 'closed'] as const).map((value) => (
          <Radio
            key={value}
            name={name}
            value={value}
            checked={signUp === value}
            onSelect={() => edit(withSignUp(draft, value))}
            label={t(`hub.servers.access.signUp.${value}`)}
            hint={t(`hub.servers.access.signUp.${value}Hint`)}
          />
        ))}
      </fieldset>
      <div className="mt-4 border-y border-border-subtle">
        <SwitchRow
          label={t('hub.servers.access.approval.label')}
          hint={t('hub.servers.access.approval.description')}
          checked={policyNeedsApproval(draft)}
          disabled={busy}
          onChange={(on) => edit(withApproval(draft, on))}
        />
      </div>
      <div className="mt-6 flex justify-end">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? t('hub.servers.access.saving') : t('hub.servers.access.save')}
        </Button>
      </div>
    </form>
  );
}

function PermissionList({ permissions }: { permissions: string[] }) {
  const t = useT();
  return <>{permissions.map((permission) => permissionLabel(t, permission)).join(', ')}</>;
}

function BotsPanel({ bots }: { bots: Bot[] }) {
  const t = useT();
  if (bots.length === 0) return <EmptyState icon="smart_toy" title={t('hub.servers.bots.empty')} />;
  return (
    <ul className={`${listClass} border-t border-border-subtle`}>
      {bots.map((bot) => (
        <li key={bot.id} className="flex items-start gap-3 py-4">
          <span className="material-symbols-outlined text-[20px] leading-6 text-text-muted" aria-hidden>
            smart_toy
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold leading-6 text-text-primary">
              {bot.name}
              <Badge tone={bot.trustLevel === 'unverified' ? 'warning' : 'neutral'}>{trustLabel(t, bot.trustLevel)}</Badge>
              {bot.enabled ? null : <Badge>{t('hub.servers.apps.disabled')}</Badge>}
            </h3>
            <p className="mt-0.5 text-pretty text-sm leading-6 text-text-secondary">
              {bot.permissions.length === 0 ? t('hub.servers.bots.noPermissions') : <PermissionList permissions={bot.permissions} />}
            </p>
            {bot.tokenConfigured ? null : <p className={hintClass}>{t('hub.servers.bots.tokenMissing')}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

const thClass = 'py-2 pr-4 text-left text-[0.8125rem] font-medium text-text-muted';
const tdClass = 'py-3 pr-4 align-top';

function RolesPanel({ roles, members }: { roles: Role[]; members: Member[] }) {
  const t = useT();
  if (roles.length === 0) return <EmptyState icon="shield" title={t('hub.servers.roles.empty')} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-border-subtle">
            <th className={thClass}>{t('hub.servers.roles.name')}</th>
            <th className={thClass}>{t('hub.servers.members.title')}</th>
            <th className={thClass}>{t('hub.servers.roles.permissions')}</th>
          </tr>
        </thead>
        <tbody>
          {roles.map((role) => {
            // Everyone holds @everyone; any other role counts its holders,
            // not only the members it is the display role of.
            const count =
              role.name === '@everyone'
                ? members.length
                : members.filter((m) => (m.roleIds ?? (m.roleId ? [m.roleId] : [])).includes(role.id)).length;
            return (
              <tr key={role.id} className="border-b border-border-subtle">
                <td className={`${tdClass} whitespace-nowrap font-medium text-text-primary`}>
                  <span
                    className={`mr-2 inline-block size-2.5 rounded-full ${role.color ? '' : 'bg-text-muted'}`}
                    style={role.color ? { backgroundColor: role.color } : undefined}
                    aria-hidden
                  />
                  {role.name}
                </td>
                <td className={`${tdClass} tabular-nums text-text-secondary`}>{count}</td>
                <td className={`${tdClass} leading-6 text-text-secondary`}>
                  <PermissionList permissions={role.permissions} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Shown only with Create Invite (creating); every viewer here also holds
 * Manage Community, which lists and revokes any invite.
 */
function InvitesPanel({
  invites,
  serverId,
  onChanged,
}: {
  invites: Invite[];
  serverId: string;
  onChanged: () => Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<Invite | null>(null);
  const [message, setMessage] = useState<Message>(null);

  async function run(action: () => Promise<unknown>, failedKey: string) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      await onChanged();
    } catch (err) {
      setMessage({
        tone: 'danger',
        text: err instanceof EmailUnverifiedError ? t(RESTRICTED_ACTION_KEYS.createInvite) : errorText(t, err, failedKey),
      });
    } finally {
      setBusy(false);
      setRevoking(null);
    }
  }

  const create = (maxUses: number | null) =>
    run(
      () =>
        jsonFetch(`/api/servers/${serverId}/invites`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(maxUses === null ? {} : { maxUses }),
        }),
      'hub.servers.invites.createFailed'
    );

  async function copy(code: string) {
    const link = `${window.location.origin}/join/${code}`;
    try {
      await navigator.clipboard.writeText(link);
      setMessage({ tone: 'success', text: t('adminSettings.invites.copied') });
    } catch {
      // No clipboard (an insecure origin): show the link to copy by hand.
      setMessage({ tone: 'info', text: link });
    }
  }

  return (
    <>
      <MessageLine message={message} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Button variant="primary" icon="add_link" onClick={() => void create(null)} disabled={busy}>
          {t('hub.servers.invites.createUnlimited')}
        </Button>
        <Button onClick={() => void create(5)} disabled={busy}>
          {t('hub.servers.invites.createLimited', { count: 5 })}
        </Button>
      </div>
      {invites.length === 0 ? (
        <EmptyState icon="link" title={t('hub.servers.invites.empty')} />
      ) : (
        <ul className={`${listClass} border-t border-border-subtle`}>
          {invites.map((invite) => (
            <li key={invite.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <code className="break-all font-mono text-sm font-medium text-text-primary">{invite.code}</code>
                <p className={hintClass}>
                  {[
                    invite.maxUses === null
                      ? t('adminSettings.invites.uses', { count: invite.currentUses })
                      : t('adminSettings.invites.usesOf', { count: invite.currentUses, max: invite.maxUses }),
                    invite.expiresAt
                      ? t('hub.servers.invites.expires', {
                          date: new Date(invite.expiresAt).toLocaleDateString(t.locale, { dateStyle: 'medium' }),
                        })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <Button size="sm" icon="content_copy" onClick={() => void copy(invite.code)}>
                {t('adminSettings.invites.copy')}
              </Button>
              <IconButton
                icon="delete"
                danger
                label={t('adminSettings.invites.revokeAria', { code: invite.code })}
                disabled={busy}
                onClick={() => setRevoking(invite)}
              />
            </li>
          ))}
        </ul>
      )}
      {revoking ? (
        <ConfirmDialog
          title={t('hub.servers.invites.revokeConfirm')}
          confirmLabel={t('hub.servers.invites.revoke')}
          busy={busy}
          onConfirm={() =>
            void run(
              () => jsonFetch(`/api/servers/${serverId}/invites/${revoking.id}`, { method: 'DELETE' }),
              'hub.servers.invites.revokeFailed'
            )
          }
          onClose={() => setRevoking(null)}
        >
          <code className="break-all font-mono">{revoking.code}</code>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function AuditPanel({ logs, members }: { logs: AuditLog[]; members: Member[] }) {
  const t = useT();
  if (logs.length === 0) return <EmptyState icon="history" title={t('hub.servers.audit.empty')} />;
  const names = new Map(members.map((member) => [member.userId, member.displayName]));
  return (
    <ul className={`${listClass} border-t border-border-subtle`}>
      {logs.map((row) => {
        const labelKey = auditActionLabelKey(row.action);
        const actor = row.actorUserId
          ? (names.get(row.actorUserId) ?? t('hub.servers.audit.formerMember'))
          : t('hub.servers.audit.system');
        const target = row.targetId ? names.get(row.targetId) : undefined;
        return (
          <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-3 text-sm">
            <p className="min-w-0 text-text-secondary">
              <span className="font-medium text-text-primary">{actor}</span> {labelKey ? t(labelKey) : row.action}
              {target ? <span className="text-text-muted"> · {target}</span> : null}
            </p>
            <time
              dateTime={row.createdAt}
              title={new Date(row.createdAt).toLocaleString(t.locale)}
              className={`flex-none ${hintClass}`}
            >
              {relativeTime(row.createdAt, t.locale)}
            </time>
          </li>
        );
      })}
    </ul>
  );
}
