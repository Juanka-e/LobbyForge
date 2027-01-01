'use client';

import { useId, useState } from 'react';
import { Checkbox } from '@/components/ui/Controls';
import { Notice } from '@/components/ui/Page';
import { hintClass, labelClass } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import { timedOutRefusalKey } from '@/lib/profile-action-errors';

/**
 * Who may create polls in text channels (docs/CHAT_POLLS.md), chosen on the
 * Poll app's card. It is not a second setting: each box IS the role's
 * `create_polls` permission, saved through the role API. So the role editor
 * and this card always agree, and the role API's own checks apply unchanged
 * — Manage Roles, the role hierarchy, and never granting a permission the
 * editor does not hold.
 */

const CREATE_POLLS = 'create_polls';
const ADMINISTRATOR = 'administrator';

export interface PollRole {
  id: string;
  name: string;
  position: number;
  permissions: string[];
}

export function PollRolesPicker({
  serverId,
  roles,
  canManageRoles,
  onChanged,
}: {
  serverId: string;
  roles: PollRole[];
  canManageRoles: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useT();
  const titleId = useId();
  const [busyRoleId, setBusyRoleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Highest role first, @everyone (position 0) last — the role editor's order.
  const ordered = [...roles].sort((a, b) => b.position - a.position);

  async function toggle(role: PollRole, grant: boolean) {
    setBusyRoleId(role.id);
    setError(null);
    const permissions = grant
      ? [...new Set([...role.permissions, CREATE_POLLS])]
      : role.permissions.filter((permission) => permission !== CREATE_POLLS);
    try {
      const res = await fetch(`/api/servers/${serverId}/roles/${role.id}`, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissions }),
      });
      if (!res.ok) {
        // A timed-out member edits no roles (lib/actor-timeout.ts).
        const timedOut = timedOutRefusalKey(await res.json().catch(() => null));
        setError(
          timedOut
            ? t(timedOut)
            : t(res.status === 403 ? 'hub.servers.apps.pollRoles.forbidden' : 'hub.servers.apps.pollRoles.failed', {
                role: role.name,
              })
        );
        return;
      }
      await onChanged();
    } catch {
      setError(t('hub.servers.apps.pollRoles.failed', { role: role.name }));
    } finally {
      setBusyRoleId(null);
    }
  }

  return (
    <div role="group" aria-labelledby={titleId} className="mt-4">
      <p id={titleId} className={labelClass}>
        {t('hub.servers.apps.pollRoles.title')}
      </p>
      <p className={`mt-0.5 max-w-2xl text-pretty ${hintClass}`}>{t('hub.servers.apps.pollRoles.hint')}</p>
      {canManageRoles ? null : <p className={hintClass}>{t('hub.servers.apps.pollRoles.needsManageRoles')}</p>}
      {ordered.length === 0 ? (
        <p className={hintClass}>{t('hub.servers.apps.pollRoles.noRoles')}</p>
      ) : (
        <ul className="mt-1 grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
          {ordered.map((role) => {
            const admin = role.permissions.includes(ADMINISTRATOR);
            return (
              <li key={role.id}>
                <Checkbox
                  checked={admin || role.permissions.includes(CREATE_POLLS)}
                  disabled={!canManageRoles || admin || busyRoleId !== null}
                  onChange={(grant) => void toggle(role, grant)}
                  label={
                    <>
                      {role.name}
                      {admin ? (
                        <span className="ml-1 font-normal text-text-muted">{t('hub.servers.apps.pollRoles.admin')}</span>
                      ) : null}
                    </>
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
      {error ? (
        <Notice tone="danger" role="alert" className="mt-2">
          {error}
        </Notice>
      ) : null}
    </div>
  );
}
