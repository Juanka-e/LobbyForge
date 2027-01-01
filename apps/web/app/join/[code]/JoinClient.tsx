/**
 * Invite-redeem landing page.
 *
 * Flow:
 *   1. Mount → GET /api/invites/{code} (public metadata endpoint) to show
 *      the server name + invite status, and whether the server reviews new
 *      members (`requiresApproval`).
 *   2. No session: "Sign in as guest" → POST /api/auth/guest, or sign in /
 *      create an account at /login, which comes back here.
 *   3. "Accept invite" → POST /api/invites/{code}/redeem. 201 = member, with
 *      a link into the lobby. 202 = the server holds newcomers for
 *      approval: a join request now waits for a moderator (the optional
 *      note goes with it). A signed-in visitor's existing request is read
 *      from GET /api/servers/{id}/join-requests/mine, so "waiting" and
 *      "declined" survive a reload; a waiting request can be withdrawn.
 *
 * No PII is rendered here — only the server's display name + invite meta.
 */
'use client';

import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import AuthPanel from '@/components/AuthPanel';
import { CaptchaField } from '@/components/captcha/CaptchaField';
import { guestRefusal } from '@/app/login/login-errors';
import { useCaptchaGate } from '@/components/captcha/useCaptchaGate';
import { Button } from '@/components/ui/Button';
import { Field, TextArea } from '@/components/ui/Controls';
import { Notice } from '@/components/ui/Page';
import { buttonClass, hintClass } from '@/components/ui/styles';
import AuthDivider from '@/app/login/AuthDivider';
import { useT } from '@/lib/i18n/client';
import EmailUnverifiedNotice, {
  handleEmailUnverified,
  useEmailRestriction,
} from '@/components/email-verification/EmailUnverifiedNotice';
import { REDEEM_FAILURE_KEYS, classifyRedeemFailure, failureFromInvite } from '@/lib/invite-redeem-error';

/** Same limit as the API (JOIN_REQUEST_NOTE_MAX_LENGTH). */
const NOTE_MAX_LENGTH = 500;

type InviteMeta = {
  code: string;
  serverId: string;
  serverName: string;
  expiresAt: string | null;
  currentUses: number;
  maxUses: number | null;
  isExpired: boolean;
  isExhausted: boolean;
  /** The server holds new members for a moderator's approval. */
  requiresApproval?: boolean;
};

type Guest = { gid: string; uid: string | null; name: string };

type RedeemResponse = {
  membership?: { serverId: string; userId: string; roleId: string };
  /** 202: a join request is waiting for a moderator. */
  status?: 'pending_approval';
  error?: string;
  /** `join_rejected` (403) / `join_request_limit` (429). */
  code?: string;
  retryAfter?: string;
};

/** The visitor's own join request that still matters (see the mine route). */
type JoinRequestState = { status: 'pending' } | { status: 'rejected'; retryAfter: string | null };

type Status =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'error'; message: string }
  | { kind: 'ok'; message: string };

export default function JoinClient({
  code,
  communityName,
  logoUrl = null,
}: {
  code: string;
  /** Shown until the invite says which community it is for. */
  communityName: string;
  logoUrl?: string | null;
}) {
  const t = useT();
  const noteId = useId();
  const [meta, setMeta] = useState<InviteMeta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  /** Counts "Try again" after the invite could not be read (not: does not exist). */
  const [attempt, setAttempt] = useState(0);
  const [canRetry, setCanRetry] = useState(false);
  const [guest, setGuest] = useState<Guest | null>(null);
  const [joinedServerId, setJoinedServerId] = useState<string | null>(null);
  const [joinRequest, setJoinRequest] = useState<JoinRequestState | null>(null);
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  // EMAIL.md §4.2 (`join_request`): the note of a join request needs a
  // verified email in `required` mode; asking without one still works.
  const emailLock = useEmailRestriction({ enabled: Boolean(meta?.requiresApproval && guest) });
  const [noteRefused, setNoteRefused] = useState(false);
  const noteLocked = emailLock.restricted || noteRefused;
  // Whether the session probe has answered: only a visitor with no session
  // creates a NEW guest, which is what the guest surface protects.
  const [probed, setProbed] = useState(false);
  const guestGate = useCaptchaGate({ surface: 'guest', expectChallenge: probed && !guest });

  // Once we have the code, fetch the public metadata. This is the only
  // request the page issues that does NOT need a session cookie.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setStatus({ kind: 'busy' });
      try {
        const res = await fetch(`/api/invites/${encodeURIComponent(code)}`, {
          method: 'GET',
          credentials: 'same-origin',
        });
        if (!res.ok) {
          if (cancelled) return;
          setCanRetry(res.status !== 404 && res.status !== 400);
          // In words, never the response body (it used to be shown as JSON).
          setMetaError(
            t(
              // 400: not even the shape of a code.
              res.status === 404 || res.status === 400
                ? 'auth.join.unknownCode'
                : res.status === 429
                  ? 'auth.join.error.rateLimited'
                  : 'auth.join.loadFailed'
            )
          );
          setStatus({ kind: 'idle' });
          return;
        }
        const data = (await res.json()) as { invite: InviteMeta };
        if (cancelled) return;
        setMeta(data.invite);
        setStatus({ kind: 'idle' });
      } catch {
        if (cancelled) return;
        setCanRetry(true);
        setMetaError(t('auth.join.loadFailed'));
        setStatus({ kind: 'idle' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, code, t]);

  // Probe an existing session so a returning visitor skips the guest step.
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/auth/guest', { method: 'GET', credentials: 'same-origin' });
        if (res.status === 401) return;
        if (!res.ok) return;
        const data = (await res.json()) as { guest: Guest };
        setGuest(data.guest);
      } catch {
        // Silent — guest is optional until the user clicks "Accept".
      } finally {
        setProbed(true);
      }
    })();
  }, []);

  // A signed-in visitor may already be waiting (or have been declined).
  const serverId = meta?.serverId ?? null;
  const signedInUid = guest?.uid ?? null;
  useEffect(() => {
    if (!serverId || !signedInUid) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/servers/${encodeURIComponent(serverId)}/join-requests/mine`, {
          method: 'GET',
          credentials: 'same-origin',
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          member?: boolean;
          request: { status: 'pending' | 'rejected'; retryAfter: string | null } | null;
        };
        if (cancelled) return;
        if (data.member) {
          setJoinedServerId(serverId);
          setStatus({ kind: 'ok', message: t('auth.join.alreadyMember') });
          return;
        }
        if (!data.request) return;
        setJoinRequest(
          data.request.status === 'pending'
            ? { status: 'pending' }
            : { status: 'rejected', retryAfter: data.request.retryAfter }
        );
      } catch {
        // Silent — the redeem answers with the same state.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [serverId, signedInUid, t]);

  const { submit: submitGuest } = guestGate;
  const createGuest = useCallback(async () => {
    setStatus({ kind: 'busy' });
    const result = await submitGuest((fields) =>
      fetch('/api/auth/guest', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteCode: code, ...fields }),
      })
    );
    if (result.kind !== 'response') {
      setStatus({ kind: 'error', message: t(result.kind === 'blocked' ? result.messageKey : 'captcha.error.network') });
      return;
    }
    const guestData = result.body.guest as Guest | undefined;
    if (!result.response.ok || !guestData) {
      setStatus({ kind: 'error', message: guestRefusal(t, result.response.status, result.body) });
      return;
    }
    setGuest(guestData);
    // The page now says who is signed in and what comes next.
    setStatus({ kind: 'idle' });
  }, [code, submitGuest, t]);

  const formatDate = useCallback((iso: string) => new Date(iso).toLocaleString(t.locale, { dateStyle: 'medium', timeStyle: 'short' }), [t.locale]);

  /**
   * A refused redeem, in words (see lib/invite-redeem-error.ts). A bare
   * 403/410 that is not a ban re-reads the invite to say whether it has
   * expired, been used up or been revoked since the page loaded — and the
   * fresh metadata disables the button for it.
   */
  const showRedeemFailure = useCallback(
    async (status: number, detail: RedeemResponse) => {
      let failure = classifyRedeemFailure(status, detail.code, detail.error);
      if (failure === 'checkInvite') {
        failure = 'generic';
        try {
          const res = await fetch(`/api/invites/${encodeURIComponent(code)}`, {
            method: 'GET',
            credentials: 'same-origin',
          });
          if (res.status === 404 || res.status === 400) {
            failure = failureFromInvite(null);
            setMetaError(t('auth.join.unknownCode'));
          } else if (res.ok) {
            const data = (await res.json()) as { invite: InviteMeta };
            failure = failureFromInvite(data.invite);
            setMeta(data.invite);
          }
        } catch {
          // Could not tell which: the generic message stands.
        }
      }
      setStatus({ kind: 'error', message: t(REDEEM_FAILURE_KEYS[failure]) });
    },
    [code, t]
  );

  const acceptInvite = useCallback(async () => {
    if (!guest) {
      setStatus({ kind: 'error', message: t('auth.join.signInFirstError') });
      return;
    }
    setStatus({ kind: 'busy' });
    try {
      const trimmedNote = noteLocked ? '' : note.trim();
      const res = await fetch(`/api/invites/${encodeURIComponent(code)}/redeem`, {
        method: 'POST',
        credentials: 'same-origin',
        ...(meta?.requiresApproval && trimmedNote
          ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: trimmedNote }) }
          : {}),
      });
      // The server reviews new members: the request now waits for a moderator.
      if (res.status === 202) {
        setJoinRequest({ status: 'pending' });
        setStatus({ kind: 'ok', message: t('auth.join.requestSent') });
        return;
      }
      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))) as RedeemResponse;
        // Only the note was refused: the request can be sent again without it.
        if (handleEmailUnverified(res.status, detail)) {
          setNoteRefused(true);
          setStatus({ kind: 'idle' });
          return;
        }
        if (res.status === 403 && detail.code === 'join_rejected') {
          setJoinRequest({ status: 'rejected', retryAfter: detail.retryAfter ?? null });
          setStatus({ kind: 'idle' });
          return;
        }
        // Expired, used up, revoked, banned, rate limited, session gone,
        // already a member, or a server error: each in words, no details.
        await showRedeemFailure(res.status, detail);
        // The sign-in choices come back with the sentence that asks for them.
        if (res.status === 401) setGuest(null);
        return;
      }
      const data = (await res.json()) as RedeemResponse;
      if (data.membership) {
        setJoinedServerId(data.membership.serverId);
        setStatus({
          kind: 'ok',
          message: meta?.serverName
            ? t('auth.join.joined', { name: meta.serverName })
            : t('auth.join.joinedUnnamed'),
        });
      } else {
        setStatus({ kind: 'error', message: t('auth.join.noMembership') });
      }
    } catch {
      // A network failure: the browser's own text ("Failed to fetch") is
      // no help to a visitor either.
      setStatus({ kind: 'error', message: t('auth.join.error.generic') });
    }
  }, [code, guest, meta?.requiresApproval, meta?.serverName, note, noteLocked, showRedeemFailure, t]);

  const cancelRequest = useCallback(async () => {
    if (!serverId) return;
    setStatus({ kind: 'busy' });
    try {
      const res = await fetch(`/api/servers/${encodeURIComponent(serverId)}/join-requests/mine`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        setStatus({ kind: 'error', message: t('auth.join.cancelFailed') });
        return;
      }
      setJoinRequest(null);
      setStatus({ kind: 'ok', message: t('auth.join.requestCancelled') });
    } catch {
      setStatus({ kind: 'error', message: t('auth.join.cancelFailed') });
    }
  }, [serverId, t]);

  const inviteUnusable = !meta || meta.isExpired || meta.isExhausted || metaError !== null;
  const busy = status.kind === 'busy';
  const waiting = joinRequest?.status === 'pending';
  const declined = joinRequest?.status === 'rejected';
  const inviteProblem = metaError ?? (meta?.isExpired ? t('auth.join.error.expired') : meta?.isExhausted ? t('auth.join.error.exhausted') : null);
  const accountHref = `/login?${new URLSearchParams({ invite: code, next: `/join/${code}` }).toString()}`;

  return (
    <AuthPanel
      heading
      eyebrow={t('auth.join.title')}
      name={meta?.serverName ?? communityName}
      logoUrl={logoUrl}
      locale={t.locale}
      footer={
        meta?.expiresAt && !inviteProblem && !joinedServerId
          ? t('auth.join.expires', { date: formatDate(meta.expiresAt) })
          : undefined
      }
    >
      <div className="grid gap-5">
        {inviteProblem && !joinedServerId && status.kind !== 'error' ? <Notice tone="danger">{inviteProblem}</Notice> : null}

        {joinedServerId ? (
          // The community itself — its settings page (/servers/{id}) is for
          // the people who manage it, and a new member would find a 404 there.
          <>
            <StatusLine status={status} />
            <a href={`/lobby?server=${encodeURIComponent(joinedServerId)}`} className={buttonClass('primary', 'lg', 'w-full')}>
              {t('auth.join.openServer')}
            </a>
          </>
        ) : metaError ? (
          <>
            <StatusLine status={status} />
            {canRetry ? (
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                disabled={busy}
                onClick={() => {
                  setMetaError(null);
                  setAttempt((count) => count + 1);
                }}
              >
                {t('auth.join.retry')}
              </Button>
            ) : null}
            <a href="/login" className={buttonClass('secondary', 'lg', 'w-full')}>
              {t('auth.join.goToSignIn')}
            </a>
          </>
        ) : !guest ? (
          <>
            {meta?.requiresApproval ? <Lead>{t('auth.join.approvalNotice')}</Lead> : null}
            <div className="relative grid gap-3">
              <CaptchaField gate={guestGate} />
              <StatusLine status={status} />
              <Button
                variant={inviteUnusable ? 'secondary' : 'primary'}
                size="lg"
                className="w-full"
                onClick={() => void createGuest()}
                disabled={busy || !probed}
                aria-busy={busy || undefined}
              >
                {t('auth.join.signInAsGuest')}
              </Button>
              <p className={`text-center ${hintClass}`}>{t('auth.join.guestHint')}</p>
            </div>
            <AuthDivider>{t('auth.login.or')}</AuthDivider>
            <a href={accountHref} className={buttonClass('secondary', 'lg', 'w-full')}>
              {t('auth.join.haveAccount')}
            </a>
          </>
        ) : (
          <>
            <p className="text-center text-sm text-text-secondary">{t('auth.join.signedInAs', { name: guest.name })}</p>
            {waiting ? <Lead>{t('auth.join.pending')}</Lead> : null}
            {declined ? (
              <Notice>
                {joinRequest.retryAfter
                  ? t('auth.join.rejected', { date: formatDate(joinRequest.retryAfter) })
                  : t('auth.join.rejectedNoDate')}
              </Notice>
            ) : null}
            {!waiting && !declined && meta?.requiresApproval ? (
              <>
                <Lead>{t('auth.join.approvalNotice')}</Lead>
                <div className="grid gap-2">
                  <Field label={t('auth.join.noteLabel')}>
                    {(ids) => (
                      <TextArea
                        {...ids}
                        rows={3}
                        value={note}
                        maxLength={NOTE_MAX_LENGTH}
                        disabled={noteLocked}
                        aria-describedby={noteLocked ? `${noteId}-locked` : undefined}
                        placeholder={t('auth.join.notePlaceholder')}
                        onChange={(event) => setNote(event.target.value)}
                      />
                    )}
                  </Field>
                  {noteLocked ? (
                    <div id={`${noteId}-locked`}>
                      <EmailUnverifiedNotice action="joinRequestNote" />
                    </div>
                  ) : null}
                </div>
              </>
            ) : null}
            <StatusLine status={status} />
            {waiting ? (
              <Button size="lg" className="w-full" onClick={() => void cancelRequest()} disabled={busy}>
                {t('auth.join.cancelRequest')}
              </Button>
            ) : declined ? null : (
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                onClick={() => void acceptInvite()}
                disabled={busy || inviteUnusable}
                aria-busy={busy || undefined}
              >
                {meta?.requiresApproval ? t('auth.join.sendRequest') : t('auth.join.accept')}
              </Button>
            )}
          </>
        )}
      </div>
    </AuthPanel>
  );
}

function Lead({ children }: { children: ReactNode }) {
  return <p className="text-pretty text-center text-sm leading-6 text-text-secondary">{children}</p>;
}

/** The last result; it stays in the page, so a screen reader hears it change. */
function StatusLine({ status }: { status: Status }) {
  return (
    <div role="status" aria-live="polite" className="empty:hidden">
      {status.kind === 'error' || status.kind === 'ok' ? (
        <Notice tone={status.kind === 'ok' ? 'success' : 'danger'}>{status.message}</Notice>
      ) : null}
    </div>
  );
}
