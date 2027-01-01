'use client';

import { useId, useMemo, useState } from 'react';
import { Modal, ModalCancelButton } from '@/components/Modal';
import { Button, IconButton } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Checkbox, Field, SwitchRow, TextInput } from '@/components/ui/Controls';
import { Badge, Notice, PageHeader } from '@/components/ui/Page';
import { FOCUS_RING } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import { ROLE_ICONS, type RoleIcon } from '@/lib/role-icons';
import { adminRefusalText } from '@/lib/profile-action-errors';

export interface RoleView {
  id: string;
  serverId: string;
  name: string;
  color: string | null;
  icon: string | null;
  displaySeparately: boolean;
  position: number;
  permissions: string[];
  memberCount: number;
  createdAt: string;
}

interface ApiRoleResponse {
  roles?: Array<Omit<RoleView, 'memberCount'>>;
  role?: Omit<RoleView, 'memberCount'>;
  error?: string;
  /** `role_gates_channels` (409): the role is the last gate of `channels`. */
  code?: string;
  channels?: Array<{ id: string; name: string }>;
  /** How many more of those channels the viewer cannot see (named nowhere). */
  hiddenChannelCount?: number;
}

/**
 * `key` is the stored permission flag (never translated); `labelKey` is
 * the message key for what the admin reads, resolved with `t` where it
 * renders.
 */
interface PermissionGroup {
  labelKey: string;
  permissions: { key: string; labelKey: string }[];
}

const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    labelKey: 'adminSettings.roles.group.general',
    permissions: [
      { key: 'administrator', labelKey: 'adminSettings.roles.perm.administrator' },
      { key: 'manage_server', labelKey: 'adminSettings.roles.perm.manageServer' },
      { key: 'manage_roles', labelKey: 'adminSettings.roles.perm.manageRoles' },
      { key: 'manage_channels', labelKey: 'adminSettings.roles.perm.manageChannels' },
      { key: 'view_audit_log', labelKey: 'adminSettings.roles.perm.viewAuditLog' },
    ],
  },
  {
    labelKey: 'adminSettings.roles.group.members',
    permissions: [
      { key: 'create_invite', labelKey: 'adminSettings.roles.perm.createInvite' },
      { key: 'kick_members', labelKey: 'adminSettings.roles.perm.kickMembers' },
      { key: 'ban_members', labelKey: 'adminSettings.roles.perm.banMembers' },
      { key: 'moderate_members', labelKey: 'adminSettings.roles.perm.moderateMembers' },
    ],
  },
  {
    labelKey: 'adminSettings.roles.group.text',
    permissions: [
      { key: 'send_messages', labelKey: 'adminSettings.roles.perm.sendMessages' },
      { key: 'read_message_history', labelKey: 'adminSettings.roles.perm.readMessageHistory' },
      { key: 'mention_everyone', labelKey: 'adminSettings.roles.perm.mentionEveryone' },
      { key: 'manage_messages', labelKey: 'adminSettings.roles.perm.manageMessages' },
      // Polls in text channels (docs/CHAT_POLLS.md); needs Send Messages too.
      { key: 'create_polls', labelKey: 'adminSettings.roles.perm.createPolls' },
      { key: 'add_reactions', labelKey: 'adminSettings.roles.perm.addReactions' },
    ],
  },
  {
    labelKey: 'adminSettings.roles.group.voice',
    permissions: [
      { key: 'connect_voice', labelKey: 'adminSettings.roles.perm.connectVoice' },
      { key: 'speak', labelKey: 'adminSettings.roles.perm.speak' },
      { key: 'stream', labelKey: 'adminSettings.roles.perm.stream' },
      { key: 'mute_members', labelKey: 'adminSettings.roles.perm.muteMembers' },
      // NOTE: 'deafen_members' hidden — no deafen-others endpoint exists
      // (self-deafen is a local client preference, permission-free).
    ],
  },
  {
    labelKey: 'adminSettings.roles.group.activities',
    permissions: [{ key: 'start_activity', labelKey: 'adminSettings.roles.perm.startActivity' }],
  },
];

/**
 * What each built-in role icon is called in the picker. The icon value
 * itself is a Material Symbols ligature and is stored as-is; only the
 * name the admin reads is translated.
 */
const ROLE_ICON_LABEL_KEYS: Record<RoleIcon, string> = {
  shield: 'adminSettings.roles.icon.shield',
  verified: 'adminSettings.roles.icon.verified',
  star: 'adminSettings.roles.icon.star',
  crown: 'adminSettings.roles.icon.crown',
  sports_esports: 'adminSettings.roles.icon.sportsEsports',
  music_note: 'adminSettings.roles.icon.musicNote',
  groups: 'adminSettings.roles.icon.groups',
  palette: 'adminSettings.roles.icon.palette',
};

const EVERYONE = '@everyone';
const ADMINISTRATOR = 'administrator';
/** Offered next to the free choice; a role's colour is data, the same in every theme. */
const COLORS = ['#7c8cff', '#4aa8ff', '#2fbf9b', '#57b560', '#e0a630', '#ec7f45', '#e5646e', '#d869b8', '#a07be6', '#8a97a8'] as const;

/**
 * Where a new role goes: the lowest free place above @everyone, so it
 * outranks nobody by accident — and a moderator, who may only create roles
 * below their own, is not refused.
 */
export function newRolePosition(roles: readonly Pick<RoleView, 'position'>[]): number {
  const taken = new Set(roles.map((role) => role.position));
  let position = 1;
  while (taken.has(position)) position += 1;
  return position;
}

/** The position that takes a role past its neighbour in the list (highest first), or null at an end. */
export function movedRolePosition(sorted: readonly RoleView[], id: string, direction: -1 | 1): number | null {
  const index = sorted.findIndex((role) => role.id === id);
  const role = sorted[index];
  const neighbour = sorted[index + direction];
  if (!role || !neighbour || role.name === EVERYONE || neighbour.name === EVERYONE) return null;
  return neighbour.position === role.position ? role.position - direction : neighbour.position;
}

/** Community Settings → Roles. Every change needs MANAGE_ROLES and a role above the one changed (server-side). */
export default function RolesClient({
  serverId,
  initialRoles,
  loadFailed = false,
}: {
  serverId: string;
  initialRoles: RoleView[];
  loadFailed?: boolean;
}) {
  const t = useT();
  const [roles, setRoles] = useState(initialRoles);
  const [dialog, setDialog] = useState<{ kind: 'create' } | { kind: 'edit' | 'delete'; role: RoleView } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const sortedRoles = useMemo(
    () => [...roles].sort((a, b) => b.position - a.position || a.createdAt.localeCompare(b.createdAt)),
    [roles]
  );
  const base = `/api/servers/${encodeURIComponent(serverId)}/roles`;

  async function refreshRoles() {
    const response = await fetch(base, { cache: 'no-store' });
    const data = (await response.json().catch(() => ({}))) as ApiRoleResponse;
    if (!response.ok || !data.roles) throw new Error(adminRefusalText(t, data, t('adminSettings.roles.reloadFailed')));
    setRoles((current) => mergeMemberCounts(data.roles ?? [], current));
  }

  async function send(method: 'POST' | 'PATCH', url: string, body: Record<string, unknown>, failedKey: string) {
    const response = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => ({}))) as ApiRoleResponse;
    if (!response.ok || !data.role) throw new Error(adminRefusalText(t, data, t(failedKey)));
  }

  async function save(role: RoleView | null, draft: RoleDraft) {
    const name = draft.name.trim();
    const look = { color: draft.color, icon: draft.icon, displaySeparately: draft.displaySeparately, permissions: draft.permissions };
    if (role) {
      await send(
        'PATCH',
        `${base}/${encodeURIComponent(role.id)}`,
        role.name === EVERYONE ? look : { ...look, name },
        'adminSettings.roles.updateFailed'
      );
    } else {
      const { color, ...rest } = look;
      await send(
        'POST',
        base,
        { ...rest, ...(color ? { color } : {}), name, position: newRolePosition(roles) },
        'adminSettings.roles.createFailed'
      );
    }
    await refreshRoles();
    setDialog(null);
    setMessage({ tone: 'success', text: t(role ? 'adminSettings.roles.updated' : 'adminSettings.roles.created', { name }) });
  }

  async function move(role: RoleView, direction: -1 | 1) {
    const position = movedRolePosition(sortedRoles, role.id, direction);
    if (position === null || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await send('PATCH', `${base}/${encodeURIComponent(role.id)}`, { position }, 'adminSettings.roles.updateFailed');
      await refreshRoles();
    } catch (err) {
      setMessage({ tone: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function remove(role: RoleView) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`${base}/${encodeURIComponent(role.id)}`, { method: 'DELETE' });
      const data = (await response.json().catch(() => ({}))) as ApiRoleResponse;
      // security-review AUTHZ-001: the server refuses to delete a channel's
      // last gating role (the channel would turn public). Name the channels
      // so the admin knows whose visibility to change first — the ones they
      // can see; the rest arrive as a count only.
      if (response.status === 409 && data.code === 'role_gates_channels') {
        const names = (data.channels ?? []).map((channel) => `#${channel.name}`);
        const hidden = typeof data.hiddenChannelCount === 'number' ? data.hiddenChannelCount : 0;
        const parts: string[] = [];
        if (names.length > 0) {
          parts.push(
            t('adminSettings.roles.gatesChannels', {
              count: names.length,
              channels: new Intl.ListFormat(t.locale, { type: 'conjunction' }).format(names),
            })
          );
        }
        if (hidden > 0) {
          parts.push(
            t(names.length > 0 ? 'adminSettings.roles.gatesAlsoHiddenChannels' : 'adminSettings.roles.gatesHiddenChannels', {
              count: hidden,
            })
          );
        }
        throw new Error(parts.length > 0 ? parts.join(' ') : t('adminSettings.roles.deleteFailed'));
      }
      if (!response.ok) throw new Error(adminRefusalText(t, data, t('adminSettings.roles.deleteFailed')));
      await refreshRoles();
      setMessage({ tone: 'success', text: t('adminSettings.roles.deleted', { name: role.name }) });
    } catch (err) {
      setMessage({ tone: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
      setDialog(null);
    }
  }

  return (
    <>
      <PageHeader
        title={t('adminSettings.roles.title')}
        description={t('adminSettings.roles.subtitle')}
        actions={
          <Button variant="primary" size="sm" icon="add" onClick={() => setDialog({ kind: 'create' })}>
            {t('adminSettings.roles.createTitle')}
          </Button>
        }
      />
      {loadFailed ? (
        <Notice tone="danger" className="mb-6">
          {t('adminSettings.roles.loadError')}
        </Notice>
      ) : null}
      {message ? (
        <Notice tone={message.tone} className="mb-6">
          {message.text}
        </Notice>
      ) : null}

      <ul className="-mx-2 divide-y divide-border-subtle">
        {sortedRoles.map((role) => {
          const everyone = role.name === EVERYONE;
          return (
            <li key={role.id} className="flex flex-wrap items-center gap-x-3 px-2 py-2.5">
              <span
                aria-hidden
                className={`grid size-8 flex-none place-items-center rounded-full ${role.color ? '' : 'text-text-muted'}`}
                style={role.color ? { color: role.color } : undefined}
              >
                {role.icon ? (
                  <span className="material-symbols-outlined text-[20px]">{role.icon}</span>
                ) : (
                  <span className="size-3 rounded-full bg-current" />
                )}
              </span>
              <div className="min-w-0 flex-1 basis-44">
                <h2 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-text-primary">
                  <span className="min-w-0 break-words">{role.name}</span>
                  {role.permissions.includes(ADMINISTRATOR) ? (
                    <Badge tone="warning" icon="shield">
                      {t('adminSettings.roles.badge.admin')}
                    </Badge>
                  ) : null}
                </h2>
                <p className="text-[0.8125rem] leading-5 text-text-muted">
                  {everyone
                    ? t('adminSettings.roles.everyoneLine')
                    : t('adminSettings.roles.memberLine', { count: role.memberCount })}
                  {role.displaySeparately ? ` · ${t('adminSettings.roles.badge.memberList')}` : null}
                </p>
              </div>
              <div className="ml-auto flex flex-none items-center">
                {everyone ? null : (
                  <>
                    <IconButton
                      icon="keyboard_arrow_up"
                      label={t('adminSettings.roles.moveUp', { name: role.name })}
                      disabled={busy || movedRolePosition(sortedRoles, role.id, -1) === null}
                      onClick={() => void move(role, -1)}
                    />
                    <IconButton
                      icon="keyboard_arrow_down"
                      label={t('adminSettings.roles.moveDown', { name: role.name })}
                      disabled={busy || movedRolePosition(sortedRoles, role.id, 1) === null}
                      onClick={() => void move(role, 1)}
                    />
                  </>
                )}
                <IconButton
                  icon="edit"
                  label={t('adminSettings.roles.edit', { name: role.name })}
                  disabled={busy}
                  onClick={() => setDialog({ kind: 'edit', role })}
                />
                {everyone ? null : (
                  <IconButton
                    icon="delete"
                    danger
                    label={t('adminSettings.roles.delete', { name: role.name })}
                    disabled={busy}
                    onClick={() => setDialog({ kind: 'delete', role })}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {dialog?.kind === 'create' || dialog?.kind === 'edit' ? (
        <RoleDialog
          role={dialog.kind === 'edit' ? dialog.role : null}
          onSave={save}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <ConfirmDialog
          title={t('adminSettings.roles.confirmDelete', { name: dialog.role.name })}
          confirmLabel={t('adminSettings.roles.confirmDeleteAction')}
          busy={busy}
          onConfirm={() => void remove(dialog.role)}
          onClose={() => setDialog(null)}
        >
          {t('adminSettings.roles.confirmDeleteBody', { count: dialog.role.memberCount })}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

interface RoleDraft {
  name: string;
  color: string | null;
  icon: string | null;
  displaySeparately: boolean;
  permissions: string[];
}

/** One form for a new role and for an existing one. */
function RoleDialog({
  role,
  onSave,
  onClose,
}: {
  role: RoleView | null;
  onSave: (role: RoleView | null, draft: RoleDraft) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const formId = useId();
  const everyone = role?.name === EVERYONE;
  const [draft, setDraft] = useState<RoleDraft>({
    name: role?.name ?? '',
    color: role ? role.color : COLORS[0],
    icon: role?.icon ?? null,
    displaySeparately: role?.displaySeparately ?? false,
    permissions: role?.permissions ?? [],
  });
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const change = (patch: Partial<RoleDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const admin = draft.permissions.includes(ADMINISTRATOR);

  async function submit() {
    if (!draft.name.trim()) return setNameError(t('adminSettings.roles.nameRequired'));
    setBusy(true);
    setError(null);
    try {
      await onSave(role, draft);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      size="xl"
      onClose={busy ? () => undefined : onClose}
      title={role ? t('adminSettings.roles.editTitle', { name: role.name }) : t('adminSettings.roles.createTitle')}
      footer={
        <>
          {error ? (
            <p role="alert" className="mr-auto min-w-0 basis-60 text-pretty text-sm text-danger">
              {error}
            </p>
          ) : null}
          <ModalCancelButton onClick={onClose} disabled={busy} />
          <Button variant="primary" type="submit" form={formId} disabled={busy} aria-busy={busy || undefined}>
            {role
              ? busy
                ? t('adminSettings.common.saving')
                : t('common.save')
              : busy
                ? t('adminSettings.common.creating')
                : t('adminSettings.common.create')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label={t('adminSettings.roles.nameLabel')}
            error={nameError}
            hint={everyone ? t('adminSettings.roles.everyoneHint') : undefined}
            className="sm:col-span-2"
          >
            {(ids) => (
              <TextInput
                {...ids}
                value={draft.name}
                maxLength={64}
                autoComplete="off"
                disabled={everyone}
                placeholder={role ? undefined : t('adminSettings.roles.namePlaceholder')}
                onChange={(event) => {
                  change({ name: event.target.value });
                  setNameError(null);
                }}
              />
            )}
          </Field>
          <ColorPicker value={draft.color} onChange={(color) => change({ color })} />
          <IconPicker value={draft.icon} color={draft.color} onChange={(icon) => change({ icon })} />
        </div>
        {everyone ? null : (
          <div className="mt-3">
            <SwitchRow
              label={t('adminSettings.roles.separate.title')}
              hint={t('adminSettings.roles.separate.description')}
              checked={draft.displaySeparately}
              onChange={(displaySeparately) => change({ displaySeparately })}
            />
          </div>
        )}

        <div className="mt-3 border-t border-border-subtle pt-5">
          <h3 className="text-[0.9375rem] font-semibold text-text-primary">{t('adminSettings.roles.permissionsTitle')}</h3>
          {admin ? (
            <Notice tone="warning" className="mt-3">
              {t('adminSettings.roles.adminWarning')}
            </Notice>
          ) : null}
          <div className="mt-4 grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {PERMISSION_GROUPS.map((group) => (
              <fieldset key={group.labelKey}>
                <legend className="mb-1 text-[0.8125rem] font-medium text-text-muted">{t(group.labelKey)}</legend>
                {group.permissions.map((permission) => (
                  <Checkbox
                    key={permission.key}
                    label={t(permission.labelKey)}
                    checked={admin || draft.permissions.includes(permission.key)}
                    disabled={admin && permission.key !== ADMINISTRATOR}
                    onChange={() => change({ permissions: togglePermission(draft.permissions, permission.key) })}
                  />
                ))}
              </fieldset>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}

const SWATCH = `relative grid size-8 flex-none cursor-pointer place-items-center rounded-full has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary`;

function ColorPicker({ value, onChange }: { value: string | null; onChange: (color: string | null) => void }) {
  const t = useT();
  const name = useId();
  const custom = value !== null && !(COLORS as readonly string[]).includes(value.toLowerCase());
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-text-primary">{t('adminSettings.roles.colorLabel')}</legend>
      <div className="flex flex-wrap gap-1.5">
        <label className={`${SWATCH} border border-border-strong text-text-muted`} title={t('adminSettings.roles.noColor')}>
          <input
            type="radio"
            name={name}
            aria-label={t('adminSettings.roles.noColor')}
            checked={value === null}
            onChange={() => onChange(null)}
            className="peer sr-only"
          />
          <span className="material-symbols-outlined text-[18px] peer-checked:hidden" aria-hidden>
            format_color_reset
          </span>
          <Picked className="text-text-primary" />
        </label>
        {COLORS.map((color) => (
          <label key={color} className={SWATCH} style={{ backgroundColor: color }} title={color}>
            <input
              type="radio"
              name={name}
              aria-label={color}
              checked={value?.toLowerCase() === color}
              onChange={() => onChange(color)}
              className="peer sr-only"
            />
            <Picked className="text-black" />
          </label>
        ))}
        <label
          className={`${SWATCH} overflow-hidden border border-border-strong text-text-secondary`}
          style={custom ? { backgroundColor: value } : undefined}
          title={t('adminSettings.roles.customColor')}
        >
          <input
            type="color"
            aria-label={t('adminSettings.roles.customColor')}
            value={value ?? COLORS[0]}
            onChange={(event) => onChange(event.target.value)}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
          <span className={`material-symbols-outlined text-[18px] ${custom ? 'text-black' : ''}`} aria-hidden>
            {custom ? 'check' : 'colorize'}
          </span>
        </label>
      </div>
    </fieldset>
  );
}

function Picked({ className }: { className: string }) {
  return (
    <span className={`material-symbols-outlined hidden text-[18px] font-bold peer-checked:block ${className}`} aria-hidden>
      check
    </span>
  );
}

function IconPicker({
  value,
  color,
  onChange,
}: {
  value: string | null;
  color: string | null;
  onChange: (icon: string | null) => void;
}) {
  const t = useT();
  // An icon set elsewhere (the API also takes an emoji) stays selectable.
  const icons: string[] = value && !(ROLE_ICONS as readonly string[]).includes(value) ? [value, ...ROLE_ICONS] : [...ROLE_ICONS];
  const tile = (selected: boolean) =>
    `grid size-8 place-items-center rounded-md transition-colors duration-150 ${FOCUS_RING} ${
      selected ? 'bg-surface-container-high ring-1 ring-inset ring-primary' : 'text-text-secondary hover:bg-surface-container'
    }`;
  return (
    <div role="group" aria-label={t('adminSettings.roles.iconLabel')}>
      <p aria-hidden className="mb-1.5 text-sm font-medium text-text-primary">
        {t('adminSettings.roles.iconLabel')}
      </p>
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          aria-pressed={value === null}
          aria-label={t('adminSettings.roles.noIcon')}
          title={t('adminSettings.roles.noIcon')}
          onClick={() => onChange(null)}
          className={tile(value === null)}
        >
          <span className="material-symbols-outlined text-[20px]" aria-hidden>
            block
          </span>
        </button>
        {icons.map((icon) => {
          const label = icon in ROLE_ICON_LABEL_KEYS ? t(ROLE_ICON_LABEL_KEYS[icon as RoleIcon]) : icon;
          return (
            <button
              key={icon}
              type="button"
              aria-pressed={value === icon}
              aria-label={label}
              title={label}
              onClick={() => onChange(icon)}
              className={tile(value === icon)}
              style={value === icon && color ? { color } : undefined}
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden>
                {icon}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function togglePermission(permissions: string[], permission: string) {
  return permissions.includes(permission)
    ? permissions.filter((item) => item !== permission)
    : [...permissions, permission];
}

function mergeMemberCounts(roles: Array<Omit<RoleView, 'memberCount'>>, current: RoleView[]) {
  const counts = new Map(current.map((role) => [role.id, role.memberCount]));
  return roles.map((role) => ({ ...role, memberCount: counts.get(role.id) ?? 0 }));
}
