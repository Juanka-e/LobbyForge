'use client';

/**
 * The join approval queue on the Members settings page: people the
 * server's access policy holds for a moderator (invite redeem or the lobby
 * auto-join filed a request). Approve creates the membership; reject
 * keeps them out and stops new requests for a cooldown. Every decision is
 * authorized again by the API (KICK_MEMBERS or MANAGE_SERVER).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Badge, Notice as NoticeBox } from '@/components/ui/Page';
import { sectionTitleClass } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import { timedOutRefusalKey } from '@/lib/profile-action-errors';
import type { JoinRequestJson } from '@/lib/join-requests';

const PAGE_SIZE = 25;
/** An account younger than this gets a "New account" badge. */
const NEW_ACCOUNT_MS = 7 * 24 * 60 * 60 * 1000;

type LoadState = 'loading' | 'ready' | 'forbidden' | 'failed';
type Notice = { tone: 'success' | 'danger'; text: string };

export default function JoinRequestsSection({ serverId }: { serverId: string }) {
  const t = useT();
  const router = useRouter();
  const [state, setState] = useState<LoadState>('loading');
  const [requests, setRequests] = useState<JoinRequestJson[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<JoinRequestJson | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const base = `/api/servers/${encodeURIComponent(serverId)}/join-requests`;

  const load = useCallback(
    async (offset: number) => {
      const response = await fetch(`${base}?status=pending&limit=${PAGE_SIZE}&offset=${offset}`, {
        credentials: 'same-origin',
      });
      if (response.status === 403) {
        setState('forbidden');
        return;
      }
      if (!response.ok) {
        setState('failed');
        return;
      }
      const data = (await response.json()) as {
        requests: JoinRequestJson[];
        pendingCount: number;
        nextOffset: number | null;
      };
      setRequests((current) => (offset === 0 ? data.requests : [...current, ...data.requests]));
      setPendingCount(data.pendingCount);
      setHasMore(data.nextOffset !== null);
      setState('ready');
    },
    [base]
  );

  useEffect(() => {
    load(0).catch(() => setState('failed'));
  }, [load]);

  const askedFormat = useMemo(
    () => new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'short' }),
    [t.locale]
  );

  function removeRequest(id: string) {
    setRequests((current) => current.filter((item) => item.id !== id));
    setPendingCount((count) => Math.max(0, count - 1));
  }

  async function decide(request: JoinRequestJson, action: 'approve' | 'reject') {
    if (busyId) return;
    setRejecting(null);
    setBusyId(request.id);
    setNotice(null);
    try {
      const response = await fetch(`${base}/${encodeURIComponent(request.id)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = (await response.json().catch(() => ({}))) as { code?: string };
      if (response.status === 409 && data.code === 'banned') {
        removeRequest(request.id);
        setNotice({ tone: 'danger', text: t('adminSettings.joinRequests.bannedRejected', { name: request.displayName }) });
        return;
      }
      if (response.status === 409 || response.status === 404) {
        removeRequest(request.id);
        setNotice({ tone: 'danger', text: t('adminSettings.joinRequests.alreadyDecided') });
        return;
      }
      // A timed-out moderator decides nothing (lib/actor-timeout.ts).
      const timedOut = timedOutRefusalKey(data);
      if (timedOut) {
        setNotice({ tone: 'danger', text: t(timedOut) });
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      removeRequest(request.id);
      if (action === 'approve') {
        setNotice({ tone: 'success', text: t('adminSettings.joinRequests.approved', { name: request.displayName }) });
        // The new member belongs in the list below.
        router.refresh();
      } else {
        setNotice({ tone: 'success', text: t('adminSettings.joinRequests.rejected', { name: request.displayName }) });
      }
    } catch {
      setNotice({ tone: 'danger', text: t('adminSettings.joinRequests.actionFailed') });
    } finally {
      setBusyId(null);
    }
  }

  function viaText(request: JoinRequestJson): string {
    if (request.source === 'auto_join') return t('adminSettings.joinRequests.viaLobby');
    if (request.inviterName) return t('adminSettings.joinRequests.viaInviteFrom', { name: request.inviterName });
    if (request.inviteCode) return t('adminSettings.joinRequests.viaInviteCode', { code: request.inviteCode });
    return t('adminSettings.joinRequests.viaInvite');
  }

  // Nobody waiting is the usual case: the queue then takes no room on the page.
  if (state === 'loading' || (state === 'ready' && requests.length === 0 && !notice)) return null;

  return (
    <section aria-labelledby="join-requests-title" className="mb-9 border-b border-border-subtle pb-7">
      <div className="mb-3 max-w-2xl">
        <h2 id="join-requests-title" className={sectionTitleClass}>
          {t('adminSettings.joinRequests.title')}
        </h2>
        <p className="mt-0.5 text-pretty text-sm leading-6 text-text-secondary">
          {state === 'ready' && pendingCount > 0 ? (
            <>
              <span className="font-medium text-text-primary">{t('adminSettings.joinRequests.pendingCount', { count: pendingCount })}</span>
              {' · '}
            </>
          ) : null}
          {t('adminSettings.joinRequests.subtitle')}
        </p>
      </div>

      {notice ? (
        <NoticeBox tone={notice.tone} role="status" className="mb-3">
          {notice.text}
        </NoticeBox>
      ) : null}

      {state === 'forbidden' ? (
        <p className="text-sm text-text-muted">{t('adminSettings.joinRequests.forbidden')}</p>
      ) : state === 'failed' ? (
        <p className="text-sm text-danger">{t('adminSettings.joinRequests.loadFailed')}</p>
      ) : requests.length === 0 ? (
        <p className="text-sm text-text-muted">{t('adminSettings.joinRequests.empty')}</p>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {requests.map((request) => {
            const isNewAccount = Date.now() - new Date(request.accountCreatedAt).getTime() < NEW_ACCOUNT_MS;
            return (
              <li key={request.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3">
                <Avatar userId={request.userId} name={request.displayName} locale={t.locale} size={36} />
                <div className="min-w-0 flex-1 basis-56">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium text-text-primary">{request.displayName}</span>
                    {request.isGuest ? <Badge>{t('common.guest')}</Badge> : null}
                    {isNewAccount ? (
                      <Badge tone="warning" icon="schedule">
                        {t('adminSettings.joinRequests.newAccount')}
                      </Badge>
                    ) : null}
                  </p>
                  <p className="text-[0.8125rem] leading-5 text-text-muted">
                    {t('adminSettings.joinRequests.askedAt', { date: askedFormat.format(new Date(request.createdAt)) })}
                    {' · '}
                    {viaText(request)}
                  </p>
                  {request.note ? (
                    <figure className="mt-1.5">
                      <figcaption className="sr-only">{t('adminSettings.joinRequests.noteLabel')}</figcaption>
                      <blockquote className="whitespace-pre-wrap break-words border-l-2 border-border-strong pl-3 text-sm leading-6 text-text-secondary">
                        {request.note}
                      </blockquote>
                    </figure>
                  ) : null}
                </div>
                <div className="flex flex-none gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => void decide(request, 'approve')}
                    disabled={busyId !== null}
                    aria-label={t('adminSettings.joinRequests.approveAria', { name: request.displayName })}
                  >
                    {t('adminSettings.joinRequests.approve')}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setRejecting(request)}
                    disabled={busyId !== null}
                    aria-label={t('adminSettings.joinRequests.rejectAria', { name: request.displayName })}
                  >
                    {t('adminSettings.joinRequests.reject')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {state === 'ready' && hasMore ? (
        <Button size="sm" className="mt-2" onClick={() => load(requests.length).catch(() => setState('failed'))}>
          {t('adminSettings.joinRequests.loadMore')}
        </Button>
      ) : null}

      {rejecting ? (
        <ConfirmDialog
          title={t('adminSettings.joinRequests.confirmReject', { name: rejecting.displayName })}
          confirmLabel={t('adminSettings.joinRequests.reject')}
          onConfirm={() => void decide(rejecting, 'reject')}
          onClose={() => setRejecting(null)}
        >
          {t('adminSettings.joinRequests.confirmRejectBody')}
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
