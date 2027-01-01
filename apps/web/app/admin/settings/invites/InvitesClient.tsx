'use client';

import { useMemo, useState } from 'react';
import { Button, IconButton } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field, SearchInput, Select } from '@/components/ui/Controls';
import { Badge, EmptyState, Notice, PageHeader, Section, type Tone } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import { adminRefusalText } from '@/lib/profile-action-errors';
import type { Translator } from '@/lib/i18n/core';
import EmailUnverifiedNotice, {
  handleEmailUnverified,
  useEmailRestriction,
} from '@/components/email-verification/EmailUnverifiedNotice';

export interface InviteView {
  id: string;
  serverId: string;
  createdBy: string | null;
  creatorName: string | null;
  code: string;
  maxUses: number | null;
  currentUses: number;
  expiresAt: string | null;
  createdAt: string;
}

/** Carries a sentence for the person, unlike the errors fetch throws. */
class Refused extends Error {}

type InviteStatus = 'active' | 'exhausted' | 'expired';
type StatusFilter = 'all' | InviteStatus;

function statusOf(invite: InviteView): InviteStatus {
  if (invite.expiresAt && new Date(invite.expiresAt).getTime() < Date.now()) return 'expired';
  if (invite.maxUses !== null && invite.currentUses >= invite.maxUses) return 'exhausted';
  return 'active';
}

function joinUrl(code: string): string {
  if (typeof window === 'undefined') return `/join/${code}`;
  return `${window.location.origin}/join/${code}`;
}

export default function InvitesClient({
  serverId,
  initialInvites,
  loadFailed,
}: {
  serverId: string;
  initialInvites: InviteView[];
  loadFailed: boolean;
}) {
  const t = useT();
  const [invites, setInvites] = useState(initialInvites);
  const [maxUses, setMaxUses] = useState('25');
  const [expiresIn, setExpiresIn] = useState('7d');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [busy, setBusy] = useState(false);
  // EMAIL.md §4.2: creating invites needs a verified email in `required` mode.
  const emailLock = useEmailRestriction();
  const [emailRefused, setEmailRefused] = useState(false);
  const [message, setMessage] = useState<{ tone: Tone; text: string } | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<InviteView | null>(null);

  // The words shown for a missing creator / expiry are searchable too,
  // in whichever language the page is in.
  const systemLabel = t('adminSettings.invites.system');
  const neverLabel = t('adminSettings.invites.never');

  const visibleInvites = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return invites.filter((invite) => {
      const status = statusOf(invite);
      if (statusFilter !== 'all' && status !== statusFilter) return false;
      if (!normalizedQuery) return true;
      return [
        invite.code,
        invite.creatorName ?? systemLabel,
        invite.createdBy ?? '',
        invite.createdAt,
        invite.expiresAt ?? neverLabel,
      ]
        .join(' ')
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [invites, query, statusFilter, systemLabel, neverLabel]);

  async function createInvite() {
    setBusy(true);
    setMessage(null);
    try {
      const body: { maxUses?: number; expiresAt?: string } = {};
      if (maxUses !== 'unlimited') body.maxUses = Number(maxUses);
      const expiresAt = expiresAtFor(expiresIn);
      if (expiresAt) body.expiresAt = expiresAt.toISOString();

      const res = await fetch(`/api/servers/${serverId}/invites`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))) as { error?: string };
        // EMAIL.md §4.2: explained by the notice below, not a raw error.
        if (handleEmailUnverified(res.status, detail)) {
          setEmailRefused(true);
          return;
        }
        throw new Refused(adminRefusalText(t, detail, t('adminSettings.invites.failed')));
      }
      const data = (await res.json()) as { invite: Omit<InviteView, 'creatorName'> };
      setInvites((current) => [{ ...data.invite, creatorName: t('adminSettings.invites.you') }, ...current]);
      setMessage({ tone: 'success', text: t('adminSettings.invites.created') });
    } catch (err) {
      // A refusal is already in words; anything else is the connection.
      setMessage({
        tone: 'danger',
        text: err instanceof Refused ? err.message : t('shell.profile.error.network'),
      });
    } finally {
      setBusy(false);
    }
  }

  async function revokeInvite(invite: InviteView) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/servers/${serverId}/invites/${invite.id}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Refused(adminRefusalText(t, detail, t('adminSettings.invites.failed')));
      }
      setInvites((current) => current.filter((candidate) => candidate.id !== invite.id));
      setMessage({ tone: 'success', text: t('adminSettings.invites.revoked') });
    } catch (err) {
      // A refusal is already in words; anything else is the connection.
      setMessage({
        tone: 'danger',
        text: err instanceof Refused ? err.message : t('shell.profile.error.network'),
      });
    } finally {
      setBusy(false);
      setPendingRevoke(null);
    }
  }

  async function copyInvite(code: string) {
    try {
      await navigator.clipboard.writeText(joinUrl(code));
      setMessage({ tone: 'success', text: t('adminSettings.invites.copied') });
    } catch {
      // No clipboard (an insecure origin): show the link to copy by hand.
      setMessage({ tone: 'info', text: joinUrl(code) });
    }
  }

  const createdFormat = useMemo(() => new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium' }), [t.locale]);

  return (
    <>
      <PageHeader title={t('adminSettings.invites.title')} description={t('adminSettings.invites.subtitle')} />

      {loadFailed ? (
        <Notice tone="danger" className="mb-6">
          {t('adminSettings.invites.loadError')}
        </Notice>
      ) : null}

      <Section title={t('adminSettings.invites.newTitle')}>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void createInvite();
          }}
        >
          <Field label={t('adminSettings.invites.expiresLabel')} className="min-w-40 flex-1 sm:max-w-52">
            {(ids) => (
              <Select {...ids} value={expiresIn} onChange={(event) => setExpiresIn(event.target.value)} disabled={busy}>
                <option value="1d">{t('adminSettings.invites.expiresIn', { count: 1 })}</option>
                <option value="7d">{t('adminSettings.invites.expiresIn', { count: 7 })}</option>
                <option value="30d">{t('adminSettings.invites.expiresIn', { count: 30 })}</option>
                <option value="never">{neverLabel}</option>
              </Select>
            )}
          </Field>
          <Field label={t('adminSettings.invites.maxUses')} className="min-w-40 flex-1 sm:max-w-52">
            {(ids) => (
              <Select {...ids} value={maxUses} onChange={(event) => setMaxUses(event.target.value)} disabled={busy}>
                {[1, 5, 25, 100].map((count) => (
                  <option key={count} value={count}>
                    {t('adminSettings.invites.uses', { count })}
                  </option>
                ))}
                <option value="unlimited">{t('adminSettings.invites.unlimited')}</option>
              </Select>
            )}
          </Field>
          <Button type="submit" variant="primary" icon="add_link" disabled={busy || emailLock.restricted}>
            {t('adminSettings.invites.create')}
          </Button>
        </form>
        {emailLock.restricted || emailRefused ? <EmailUnverifiedNotice action="createInvite" className="mt-4" /> : null}
        {message ? (
          <Notice tone={message.tone} className="mt-4 break-all">
            {message.text}
          </Notice>
        ) : null}
      </Section>

      <Section title={t('adminSettings.invites.listTitle')} description={t('adminSettings.invites.explainer')}>
        {invites.length > 0 ? (
          <div className="mb-3 flex flex-wrap gap-2">
            <SearchInput
              label={t('adminSettings.invites.searchPlaceholder')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="flex-1 basis-full sm:basis-60"
            />
            <Select
              aria-label={t('adminSettings.invites.statusFilter')}
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
              className="flex-1 basis-full sm:w-44 sm:flex-none sm:basis-auto"
            >
              <option value="active">{t('adminSettings.invites.filter.active')}</option>
              <option value="all">{t('adminSettings.invites.filter.all')}</option>
              <option value="expired">{t('adminSettings.invites.status.expired')}</option>
              <option value="exhausted">{t('adminSettings.invites.status.exhausted')}</option>
            </Select>
          </div>
        ) : null}

        {visibleInvites.length === 0 ? (
          loadFailed ? null : (
            <EmptyState
              icon="link"
              title={invites.length === 0 ? t('adminSettings.invites.empty') : t('adminSettings.invites.emptyFiltered')}
            />
          )
        ) : (
          <ul className="divide-y divide-border-subtle">
            {visibleInvites.map((invite) => {
              const status = statusOf(invite);
              return (
                <li key={invite.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="flex flex-wrap items-center gap-2">
                      <code className="break-all font-mono text-sm font-medium text-text-primary">{invite.code}</code>
                      {status === 'active' ? null : (
                        <Badge tone={status === 'expired' ? 'danger' : 'neutral'}>{t(`adminSettings.invites.status.${status}`)}</Badge>
                      )}
                    </p>
                    <p className="text-[0.8125rem] leading-5 text-text-muted">
                      {t('adminSettings.invites.by', {
                        name: invite.creatorName ?? systemLabel,
                        date: createdFormat.format(new Date(invite.createdAt)),
                      })}
                    </p>
                  </div>
                  <p className="text-[0.8125rem] leading-5 text-text-secondary sm:w-44">
                    <span className="block tabular-nums">
                      {invite.maxUses === null
                        ? t('adminSettings.invites.uses', { count: invite.currentUses })
                        : t('adminSettings.invites.usesOf', { count: invite.currentUses, max: invite.maxUses })}
                    </span>
                    {status === 'expired' ? null : (
                      <span className="block text-text-muted">{expiresLabelFor(t, invite.expiresAt)}</span>
                    )}
                  </p>
                  <div className="ml-auto flex flex-none items-center gap-1">
                    {status === 'active' ? (
                      <Button size="sm" icon="content_copy" onClick={() => void copyInvite(invite.code)}>
                        {t('adminSettings.invites.copy')}
                      </Button>
                    ) : null}
                    <IconButton
                      icon="delete"
                      danger
                      label={t('adminSettings.invites.revokeAria', { code: invite.code })}
                      onClick={() => setPendingRevoke(invite)}
                      disabled={busy}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {pendingRevoke ? (
        <ConfirmDialog
          title={t('adminSettings.invites.revokeTitle')}
          confirmLabel={t('adminSettings.invites.revoke')}
          busy={busy}
          onConfirm={() => void revokeInvite(pendingRevoke)}
          onClose={() => setPendingRevoke(null)}
        >
          {t('adminSettings.invites.revokeBody', { code: pendingRevoke.code })}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function expiresAtFor(value: string): Date | null {
  if (value === 'never') return null;
  const days = value === '1d' ? 1 : value === '30d' ? 30 : 7;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

function expiresLabelFor(t: Translator, expiresAt: string | null): string {
  if (!expiresAt) return t('adminSettings.invites.neverExpires');
  const hours = Math.floor((new Date(expiresAt).getTime() - Date.now()) / (60 * 60 * 1000));
  if (hours < 1) return t('adminSettings.invites.left.underHour');
  return hours < 48
    ? t('adminSettings.invites.left.hours', { count: hours })
    : t('adminSettings.invites.left.days', { count: Math.floor(hours / 24) });
}
