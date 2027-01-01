'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import { ModerationDialog, type ModerationRequest } from '@/components/modals/profile/ModerationDialog';
import { Button, IconButton } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Checkbox, SearchInput, Select } from '@/components/ui/Controls';
import { Badge, EmptyState, Notice, PageHeader } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import { displayRoleOf } from '@/lib/display-role';
import { GENERIC_REFUSAL_KEY, profileActionErrorMessage } from '@/lib/profile-action-errors';
import JoinRequestsSection from './JoinRequestsSection';
import BansSection from './BansSection';

export interface MemberView {
  userId: string;
  displayName: string;
  globalDisplayName: string;
  nickname: string | null;
  /** The account's handle; null = none chosen. */
  username?: string | null;
  avatarUrl: string | null;
  isGuest: boolean;
  roleName: string | null;
  roleColor: string | null;
  roleIds: string[];
  joinedAt: string;
  /**
   * EMAIL.md §5: whether the account proved its address. `none` for guests
   * and accounts without one; absent when it could not be read.
   */
  emailState?: 'verified' | 'unverified' | 'none';
}

export interface RoleOption {
  id: string;
  name: string;
  color: string | null;
  position: number;
  permissions: string[];
}

/**
 * What the viewer may do, worked out on the server from the same rules the
 * routes apply: a control the viewer could only be refused is not drawn.
 */
export interface MemberCapabilities {
  /** Manage Roles — the role picker and Save roles. */
  setRoles: boolean;
  /** Kick Members — Kick (leaving yourself is always allowed). */
  kick: boolean;
  /** Ban Members. */
  ban: boolean;
  /** Kick Members or Manage Community — the join-request queue. */
  reviewJoinRequests: boolean;
  /** Instance admin — marking an address verified. */
  verifyEmail: boolean;
}

const ALL_CAPABILITIES: MemberCapabilities = {
  setRoles: true,
  kick: true,
  ban: true,
  reviewJoinRequests: true,
  verifyEmail: true,
};

type SortMode = 'recent' | 'oldest' | 'name';

export default function MembersClient({
  serverId,
  currentUserId,
  ownerUserId,
  members,
  roles,
  loadFailed = false,
  capabilities = ALL_CAPABILITIES,
}: {
  serverId: string;
  currentUserId: string | null;
  ownerUserId: string | null;
  members: MemberView[];
  roles: RoleOption[];
  loadFailed?: boolean;
  capabilities?: MemberCapabilities;
}) {
  const t = useT();
  const listTitleId = useId();
  const [memberList, setMemberList] = useState(members);
  // An approved join request refreshes the page: take the new server list.
  useEffect(() => setMemberList(members), [members]);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [draftRoles, setDraftRoles] = useState<string[]>([]);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ kind: 'kick' | 'ban' | 'leave'; member: MemberView } | null>(null);
  const [banRevision, setBanRevision] = useState(0);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  // A member with no role shows as "Guest" or "Member" — interface words,
  // so they follow the language; real role names are data and do not.
  const guestLabel = t('common.guest');
  const memberLabel = t('adminSettings.members.memberRole');
  const roleNameOf = (member: MemberView) => member.roleName ?? (member.isGuest ? guestLabel : memberLabel);

  const roleOptions = useMemo(() => {
    const names = new Set<string>();
    for (const member of memberList) names.add(member.roleName ?? (member.isGuest ? guestLabel : memberLabel));
    return ['all', ...Array.from(names).sort((a, b) => a.localeCompare(b))];
  }, [memberList, guestLabel, memberLabel]);

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return memberList
      .filter((member) => {
        const roleName = member.roleName ?? (member.isGuest ? guestLabel : memberLabel);
        if (roleFilter !== 'all' && roleName !== roleFilter) return false;
        if (!normalizedQuery) return true;
        return [
          member.displayName,
          member.globalDisplayName,
          member.nickname ?? '',
          member.username ?? '',
          member.userId,
          roleName,
        ].some((value) => value.toLowerCase().includes(normalizedQuery));
      })
      .sort((a, b) => {
        if (sortMode === 'name') return a.displayName.localeCompare(b.displayName);
        const aTime = new Date(a.joinedAt).getTime();
        const bTime = new Date(b.joinedAt).getTime();
        return sortMode === 'recent' ? bTime - aTime : aTime - bTime;
      });
  }, [memberList, query, roleFilter, sortMode, guestLabel, memberLabel]);

  const joinedFormat = useMemo(
    () => new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium' }),
    [t.locale]
  );

  const total = memberList.length;
  const guests = memberList.filter((m) => m.isGuest).length;

  // The hierarchy the member routes apply (lib/member-authorization.ts):
  // only the owner skips it. Anyone else acts on a member only when their
  // own highest role sits strictly above the member's, and hands out only
  // roles below it. A member with no role ranks below every role.
  const rolePosition = useMemo(() => new Map(roles.map((role) => [role.id, role.position])), [roles]);
  const highestOf = (roleIds: readonly string[]) =>
    roleIds.reduce((highest, id) => Math.max(highest, rolePosition.get(id) ?? -1), -1);
  const viewerIsOwner = currentUserId !== null && currentUserId === ownerUserId;
  const viewerHighest = viewerIsOwner
    ? Number.POSITIVE_INFINITY
    : highestOf(memberList.find((m) => m.userId === currentUserId)?.roleIds ?? []);
  const outranksMember = (member: MemberView) => viewerIsOwner || viewerHighest > highestOf(member.roleIds);
  const assignable = (role: RoleOption) => viewerIsOwner || role.position < viewerHighest;

  function openMember(member: MemberView) {
    if (expandedUserId === member.userId) {
      setExpandedUserId(null);
      return;
    }
    setExpandedUserId(member.userId);
    setDraftRoles(member.roleIds);
    setMessage(null);
  }

  /**
   * A refusal in the viewer's language, from the route's `code` — never
   * its English `error`, which every language used to see. A failure with
   * no known reason keeps this page's own "Could not …" sentence.
   */
  async function refusalText(action: 'roles' | 'kick' | 'ban', response: Response, fallbackKey: string): Promise<string> {
    const detail = (await response.json().catch(() => ({}))) as { code?: unknown; permissions?: unknown };
    const message = profileActionErrorMessage(action, {
      status: response.status,
      code: detail.code,
      permissions: detail.permissions,
    });
    return message.key === GENERIC_REFUSAL_KEY ? t(fallbackKey) : t(message.key, message.params);
  }

  async function saveRoles(member: MemberView) {
    if (busyUserId) return;
    setBusyUserId(member.userId);
    setMessage(null);
    try {
      const response = await fetch(
        `/api/servers/${encodeURIComponent(serverId)}/members/${encodeURIComponent(member.userId)}/role`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roleIds: draftRoles }),
        }
      );
      if (!response.ok) {
        setMessage({ tone: 'danger', text: await refusalText('roles', response, 'adminSettings.members.rolesFailed') });
        return;
      }
      // The display role, as the server stores it: the highest role other
      // than @everyone (taking the first one sent showed "@everyone").
      const roleById = new Map(roles.map((role) => [role.id, role]));
      const primary = displayRoleOf(
        draftRoles.map((id) => roleById.get(id)).filter((role): role is RoleOption => role !== undefined)
      );
      setMemberList((current) =>
        current.map((item) =>
          item.userId === member.userId
            ? { ...item, roleIds: draftRoles, roleName: primary?.name ?? null, roleColor: primary?.color ?? null }
            : item
        )
      );
      setMessage({ tone: 'success', text: t('adminSettings.members.rolesUpdated') });
    } catch {
      setMessage({ tone: 'danger', text: t('shell.profile.error.network') });
    } finally {
      setBusyUserId(null);
    }
  }

  /** The member is gone from here: kicked, banned, or left. */
  function removed(member: MemberView, key: string) {
    setAsking(null);
    setMemberList((current) => current.filter((item) => item.userId !== member.userId));
    setExpandedUserId(null);
    setMessage({ tone: 'success', text: t(key, { name: member.displayName }) });
  }

  /** Resolves to why it failed, for the dialog that asked, or null. */
  async function kickMember(member: MemberView, doneKey: string): Promise<string | null> {
    try {
      const response = await fetch(
        `/api/servers/${encodeURIComponent(serverId)}/members/${encodeURIComponent(member.userId)}`,
        { method: 'DELETE' }
      );
      if (!response.ok) return await refusalText('kick', response, 'adminSettings.members.kickFailed');
      if (member.userId === currentUserId) {
        // A full load: nothing cached here is theirs to see any more.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign('/lobby');
        return null;
      }
      removed(member, doneKey);
      return null;
    } catch {
      return t('shell.profile.error.network');
    }
  }

  async function banMember(member: MemberView, request: ModerationRequest): Promise<string | null> {
    try {
      const response = await fetch(`/api/servers/${encodeURIComponent(serverId)}/bans`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: member.userId,
          reason: request.reason,
          ...(request.durationMs ? { expiresAt: new Date(Date.now() + request.durationMs).toISOString() } : {}),
        }),
      });
      if (!response.ok) return await refusalText('ban', response, 'adminSettings.members.banFailed');
      removed(member, 'adminSettings.members.banned');
      // The ban list below reads again.
      setBanRevision((revision) => revision + 1);
      return null;
    } catch {
      return t('shell.profile.error.network');
    }
  }

  async function markEmailVerified(member: MemberView) {
    if (busyUserId) return;
    setBusyUserId(member.userId);
    setMessage(null);
    try {
      const response = await fetch(`/api/admin/users/${encodeURIComponent(member.userId)}/verify-email`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (!response.ok) {
        throw new Error(
          response.status === 404 ? t('adminSettings.members.email.markNotFound') : t('adminSettings.members.email.markFailed')
        );
      }
      setMemberList((current) =>
        current.map((item) => (item.userId === member.userId ? { ...item, emailState: 'verified' } : item))
      );
      setMessage({ tone: 'success', text: t('adminSettings.members.email.marked', { name: member.displayName }) });
    } catch (err) {
      setMessage({ tone: 'danger', text: (err as Error).message });
    } finally {
      setBusyUserId(null);
    }
  }

  function toggleDraftRole(roleId: string) {
    setDraftRoles((current) =>
      current.includes(roleId) ? current.filter((id) => id !== roleId) : [...current, roleId]
    );
  }

  const pickableRoles = roles.filter((role) => role.name !== '@everyone');

  return (
    <>
      <PageHeader title={t('adminSettings.members.title')} description={t('adminSettings.members.subtitle')} />

      {loadFailed ? (
        <Notice tone="danger" className="mb-6">
          {t('adminSettings.members.loadError')}
        </Notice>
      ) : null}
      {capabilities.reviewJoinRequests ? <JoinRequestsSection serverId={serverId} /> : null}

      <section aria-labelledby={listTitleId}>
        <h2 id={listTitleId} className="mb-3 text-[0.9375rem] font-semibold leading-6 text-text-primary">
          {[
            t('adminSettings.members.count', { count: total }),
            guests > 0 ? t('adminSettings.members.guestCount', { count: guests }) : null,
            filtered.length !== total ? t('adminSettings.members.shownCount', { count: filtered.length }) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </h2>
        <div className="mb-3 flex flex-wrap gap-2">
          <SearchInput
            label={t('adminSettings.members.searchPlaceholder')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="flex-1 basis-full sm:basis-60"
          />
          <Select
            aria-label={t('adminSettings.members.roleFilter')}
            value={roleFilter}
            onChange={(event) => setRoleFilter(event.target.value)}
            className="w-40 flex-1 basis-0 sm:flex-none sm:basis-auto"
          >
            {roleOptions.map((role) => (
              <option key={role} value={role}>
                {role === 'all' ? t('adminSettings.members.allRoles') : role}
              </option>
            ))}
          </Select>
          <Select
            aria-label={t('adminSettings.members.sortLabel')}
            value={sortMode}
            onChange={(event) => setSortMode(event.target.value as SortMode)}
            className="w-44 flex-1 basis-0 sm:flex-none sm:basis-auto"
          >
            <option value="recent">{t('adminSettings.members.sort.recent')}</option>
            <option value="oldest">{t('adminSettings.members.sort.oldest')}</option>
            <option value="name">{t('adminSettings.members.sort.name')}</option>
          </Select>
        </div>

        {message ? (
          <Notice tone={message.tone} className="my-4">
            {message.text}
          </Notice>
        ) : null}

        {filtered.length === 0 ? (
          loadFailed ? null : (
            <EmptyState
              icon="group"
              title={memberList.length === 0 ? t('adminSettings.members.emptyNone') : t('adminSettings.members.emptyFiltered')}
            />
          )
        ) : (
          <ul className="divide-y divide-border-subtle">
            {filtered.map((member) => {
              const expanded = expandedUserId === member.userId;
              const protectedMember = member.userId === ownerUserId;
              const self = member.userId === currentUserId;
              const busy = busyUserId === member.userId;
              // Only the actions this viewer may take on this member; with
              // none, the row offers no drawer at all.
              const showMarkVerified = capabilities.verifyEmail && member.emailState === 'unverified';
              // The routes' hierarchy (lib/member-authorization.ts): a
              // permission is not enough, the viewer must also outrank the
              // member. Leaving is always allowed; nobody changes their own
              // roles or acts on the owner.
              const outranks = outranksMember(member);
              const showKick = !protectedMember && (self || (capabilities.kick && outranks));
              const showBan = capabilities.ban && !protectedMember && !self && outranks;
              const showRoles = capabilities.setRoles && !protectedMember && !self && outranks;
              const hasActions = showRoles || showMarkVerified || showKick || showBan;
              const drawerId = `${listTitleId}-${member.userId}`;
              return (
                <li key={member.userId} className="py-2.5">
                  <div className="flex items-center gap-3">
                    <Avatar userId={member.userId} name={member.displayName} avatarUrl={member.avatarUrl} locale={t.locale} size={36} />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="min-w-0 truncate text-sm font-medium text-text-primary">{member.displayName}</span>
                        {protectedMember ? (
                          <Badge tone="info" icon="crown">
                            {t('adminSettings.members.badge.owner')}
                          </Badge>
                        ) : null}
                        {protectedMember && roleNameOf(member) === t('adminSettings.members.badge.owner') ? null : (
                          <RoleBadge label={roleNameOf(member)} color={member.roleColor} />
                        )}
                      </p>
                      <p className="text-[0.8125rem] leading-5 text-text-muted">
                        {member.username ? `@${member.username} · ` : member.nickname ? `${member.globalDisplayName} · ` : null}
                        {t('adminSettings.members.joined', { date: joinedFormat.format(new Date(member.joinedAt)) })}
                        {member.emailState === 'verified' || member.emailState === 'unverified' ? (
                          <>
                            {' · '}
                            <EmailState state={member.emailState} />
                          </>
                        ) : null}
                      </p>
                    </div>
                    {hasActions ? (
                      <IconButton
                        icon={expanded ? 'expand_less' : 'more_horiz'}
                        label={t('adminSettings.members.manage', { name: member.displayName })}
                        aria-expanded={expanded}
                        aria-controls={expanded ? drawerId : undefined}
                        onClick={() => openMember(member)}
                      />
                    ) : null}
                  </div>
                  {expanded && hasActions ? (
                    <div id={drawerId} className="mb-2 mt-3 border-l-2 border-border-strong pl-4 sm:ml-[1.0625rem] sm:pl-7">
                      {showRoles ? (
                        <fieldset className="mb-4">
                          <legend className="mb-1 text-sm font-medium text-text-primary">{t('adminSettings.members.roles')}</legend>
                          <div className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
                            {pickableRoles.map((role) => (
                              <Checkbox
                                key={role.id}
                                label={role.name}
                                checked={draftRoles.includes(role.id)}
                                // Only roles below the viewer's own can be handed out or taken away.
                                disabled={busy || !assignable(role)}
                                onChange={() => toggleDraftRole(role.id)}
                              />
                            ))}
                          </div>
                          {roles.some((role) => draftRoles.includes(role.id) && role.permissions.includes('administrator')) ? (
                            <Notice tone="warning" className="mt-3">
                              {t('adminSettings.members.adminWarning')}
                            </Notice>
                          ) : null}
                        </fieldset>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        {showRoles ? (
                          <Button size="sm" variant="primary" onClick={() => void saveRoles(member)} disabled={busy}>
                            {t('adminSettings.members.saveRoles')}
                          </Button>
                        ) : null}
                        {showMarkVerified ? (
                          <Button size="sm" onClick={() => void markEmailVerified(member)} disabled={busy}>
                            {t('adminSettings.members.email.mark')}
                          </Button>
                        ) : null}
                        {showKick ? (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => setAsking({ kind: self ? 'leave' : 'kick', member })}
                            disabled={busy}
                          >
                            {self ? t('adminSettings.members.leave') : t('adminSettings.members.kick')}
                          </Button>
                        ) : null}
                        {showBan ? (
                          <Button size="sm" variant="danger" onClick={() => setAsking({ kind: 'ban', member })} disabled={busy}>
                            {t('adminSettings.members.ban')}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {capabilities.ban ? <BansSection key={banRevision} serverId={serverId} /> : null}

      {asking?.kind === 'kick' || asking?.kind === 'ban' ? (
        <ModerationDialog
          kind={asking.kind}
          name={asking.member.displayName}
          onCancel={() => setAsking(null)}
          onConfirm={(request) =>
            request.kind === 'ban' ? banMember(asking.member, request) : kickMember(asking.member, 'adminSettings.members.kicked')
          }
        />
      ) : null}
      {asking?.kind === 'leave' ? (
        <ConfirmDialog
          title={t('adminSettings.members.confirmLeave')}
          confirmLabel={t('adminSettings.members.leave')}
          onConfirm={async () => {
            const failure = await kickMember(asking.member, 'adminSettings.members.kicked');
            if (failure) {
              setAsking(null);
              setMessage({ tone: 'danger', text: failure });
            }
          }}
          onClose={() => setAsking(null)}
        >
          {t('adminSettings.members.confirmLeaveBody')}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** Words and an icon, never colour alone (verified / not verified). */
function EmailState({ state }: { state: 'verified' | 'unverified' }) {
  const t = useT();
  const verified = state === 'verified';
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap align-bottom">
      <span className={`material-symbols-outlined text-[16px] ${verified ? 'text-success' : 'text-ember'}`} aria-hidden>
        {verified ? 'verified' : 'mark_email_unread'}
      </span>
      <span>{t(verified ? 'adminSettings.members.email.verified' : 'adminSettings.members.email.unverified')}</span>
    </span>
  );
}

/** A role's colour is a dot, so its name stays readable whatever was picked. */
function RoleBadge({ label, color }: { label: string; color: string | null }) {
  return (
    <Badge>
      {color ? <span aria-hidden className="size-2 flex-none rounded-full" style={{ backgroundColor: color }} /> : null}
      {label}
    </Badge>
  );
}
