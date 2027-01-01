'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { useT } from '@/lib/i18n/client';
import { Button } from '@/components/ui/Button';
import { Field, PasswordInput, TextInput } from '@/components/ui/Controls';
import { Badge, Notice, Row } from '@/components/ui/Page';
import { labelClass } from '@/components/ui/styles';
import EmailCodeEntry, { type ResendOutcome } from '@/components/email-verification/EmailCodeEntry';
import { formatCountdown, needsVerification, retryInstant, sendRefusalNotice } from '@/components/email-verification/email-status';
import { useCountdown } from '@/components/email-verification/useCountdown';
import { refreshEmailStatus, useEmailStatus } from '@/components/email-verification/email-status-store';

const CHANGE_ENDPOINT = '/api/auth/email/change';

/** Why an email change was refused, as a message key (EMAIL.md §4.3). */
export function changeErrorKey(httpStatus: number, body: unknown): string {
  const code = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : null;
  if (code === 'invalid_password') return 'emailVerification.change.error.password';
  if (code === 'invalid_email') return 'emailVerification.change.error.email';
  if (code === 'email_taken') return 'emailVerification.change.error.taken';
  if (code === 'disposable_email') return 'emailVerification.change.error.disposable';
  if (httpStatus === 429 || httpStatus === 503) return sendRefusalNotice(httpStatus, body).key;
  return 'emailVerification.change.error.generic';
}

type ChangeResult =
  | { kind: 'changed' }
  | { kind: 'pending' }
  | { kind: 'error'; key: string; retryAt: string | null };

async function postChange(newEmail: string, currentPassword: string): Promise<ChangeResult> {
  let response: Response;
  try {
    response = await fetch(CHANGE_ENDPOINT, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ newEmail, currentPassword }),
    });
  } catch {
    return { kind: 'error', key: 'emailVerification.error.network', retryAt: null };
  }
  const body = (await response.json().catch(() => ({}))) as { changed?: unknown; pending?: unknown; retryAfter?: unknown };
  if (response.ok) return body.pending === true || response.status === 202 ? { kind: 'pending' } : { kind: 'changed' };
  return {
    kind: 'error',
    key: changeErrorKey(response.status, body),
    retryAt: response.status === 429 ? retryInstant(body.retryAfter) : null,
  };
}

/**
 * Settings → My account → Email: the address, whether it is verified, the
 * code entry while it is not, and "Change email" (current password + the
 * new address). With mail set up the change waits for the code sent to
 * the new inbox; with no mail and verification off it is immediate.
 */
export default function AccountEmailSection({ email }: { email: string | null }) {
  const t = useT();
  const router = useRouter();
  const { status, loaded } = useEmailStatus();
  const [editing, setEditing] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  // A rate limit says when the next try is allowed: count down to it.
  const [retryAt, setRetryAt] = useState<string | null>(null);
  const retryIn = useCountdown(errorKey === 'emailVerification.error.rateLimited' ? retryAt : null);
  const waitingToRetry = retryIn === null ? Boolean(retryAt) && errorKey === 'emailVerification.error.rateLimited' : retryIn > 0;
  const [notice, setNotice] = useState<string | null>(null);
  // What the last change sent, kept while this page is open so "Resend"
  // can ask again without retyping the password.
  const lastChange = useRef<{ newEmail: string; password: string } | null>(null);
  const [changeResendAt, setChangeResendAt] = useState<string | null>(null);

  const current = status?.email ?? email;
  const verified = status?.verified ?? false;
  const asksForVerification = status && needsVerification(status) ? status : null;
  const pendingChange = status?.pendingChange ?? null;
  // No mail and verification off: the server changes the address at once.
  const direct = status ? status.mode === 'off' && !status.mailConfigured : false;

  function openEditor() {
    setEditing(true);
    setErrorKey(null);
    setNotice(null);
    setNewEmail(pendingChange ?? '');
    setPassword('');
  }

  async function submitChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!event.currentTarget.checkValidity()) {
      event.currentTarget.reportValidity();
      return;
    }
    const address = newEmail.trim();
    if (current && address.toLowerCase() === current.toLowerCase()) {
      setErrorKey('emailVerification.change.error.same');
      return;
    }
    setBusy(true);
    setErrorKey(null);
    setRetryAt(null);
    const result = await postChange(address, password);
    setBusy(false);
    if (result.kind === 'error') {
      setErrorKey(result.key);
      setRetryAt(result.retryAt);
      return;
    }
    setEditing(false);
    setPassword('');
    if (result.kind === 'changed') {
      lastChange.current = null;
      setNotice(t('emailVerification.change.changed', { email: address }));
      await refreshEmailStatus();
      router.refresh();
      return;
    }
    lastChange.current = { newEmail: address, password };
    setChangeResendAt(null);
    await refreshEmailStatus();
  }

  async function resendChange(): Promise<ResendOutcome> {
    const last = lastChange.current;
    if (!last) return { ok: false, notice: { key: 'emailVerification.change.error.resendNeedsPassword' } };
    const result = await postChange(last.newEmail, last.password);
    if (result.kind === 'error') return { ok: false, notice: { key: result.key }, retryAt: result.retryAt };
    // The server answers with no cooldown instant for a change: hold "Resend" for the documented 60 s.
    const at = new Date(Date.now() + 60_000).toISOString();
    setChangeResendAt(at);
    return { ok: true, resendAvailableAt: at };
  }

  return (
    <Row
      label={t('settings.account.identity.email')}
      hint={
        <span className="flex flex-wrap items-center gap-2">
          <span className="break-all">{current ?? t('settings.account.identity.emailNotSet')}</span>
          {/* "Not verified" means nothing while the instance does not ask. */}
          {current && loaded && status && (verified || status.mode !== 'off') ? (
            verified ? (
              <Badge tone="success" icon="verified">
                {t('emailVerification.state.verified')}
              </Badge>
            ) : (
              <Badge tone="warning" icon="mark_email_unread">
                {t('emailVerification.state.unverified')}
              </Badge>
            )
          ) : null}
        </span>
      }
      control={
        editing ? null : (
          <Button size="sm" aria-label={t('emailVerification.action.changeEmail')} onClick={openEditor}>
            {t('settings.account.security.change')}
          </Button>
        )
      }
    >
      {notice ? (
        <Notice tone="success" className="mt-3">
          {notice}
        </Notice>
      ) : null}

      {pendingChange && !editing ? (
        <div className="mt-3 space-y-3">
          <div>
            <h3 className={labelClass}>{t('emailVerification.change.pendingTitle')}</h3>
            <p className="mt-0.5 text-pretty text-sm leading-6 text-text-secondary">
              {t('emailVerification.change.pendingBody', { email: pendingChange })}
            </p>
          </div>
          <EmailCodeEntry
            purpose="change"
            resend={lastChange.current ? resendChange : null}
            resendAvailableAt={changeResendAt}
            showLabel
            onConfirmed={(answer) => {
              lastChange.current = null;
              setNotice(
                t(
                  answer.warning === 'sessions_not_revoked'
                    ? 'emailVerification.change.confirmedNoticeSessionsKept'
                    : 'emailVerification.change.confirmedNotice',
                  { email: pendingChange }
                )
              );
              router.refresh();
            }}
            extraActions={
              lastChange.current ? null : (
                <Button variant="ghost" onClick={openEditor}>
                  {t('emailVerification.change.sendAgain')}
                </Button>
              )
            }
          />
        </div>
      ) : null}

      {asksForVerification && !pendingChange && !editing ? (
        <div className="mt-3 space-y-3">
          <Notice tone="warning" icon="mark_email_unread">
            <h3 className="font-medium">
              {t(asksForVerification.restricted ? 'emailVerification.banner.titleRestricted' : 'emailVerification.banner.title')}
            </h3>
            <p>{t('emailVerification.banner.body', { email: asksForVerification.email ?? '' })}</p>
            {asksForVerification.mailConfigured ? null : <p>{t('emailVerification.banner.mailOff')}</p>}
          </Notice>
          <EmailCodeEntry
            purpose="verify"
            resend={asksForVerification.mailConfigured ? 'verify' : null}
            resendAvailableAt={asksForVerification.resendAvailableAt}
            showLabel
          />
        </div>
      ) : null}

      {editing ? (
        <form onSubmit={submitChange} noValidate className="mt-3 space-y-4">
          <h3 className={labelClass}>{t('emailVerification.change.title')}</h3>
          <p className="max-w-2xl text-pretty text-sm leading-6 text-text-secondary">
            {t(direct ? 'emailVerification.change.leadDirect' : 'emailVerification.change.leadConfirm')}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('emailVerification.change.newEmail')}>
              {(field) => (
                <TextInput
                  {...field}
                  type="email"
                  value={newEmail}
                  onChange={(event) => setNewEmail(event.target.value)}
                  required
                  autoFocus
                  maxLength={254}
                  autoComplete="email"
                />
              )}
            </Field>
            <Field label={t('emailVerification.change.currentPassword')}>
              {(field) => (
                <PasswordInput
                  {...field}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  autoComplete="current-password"
                />
              )}
            </Field>
          </div>
          {errorKey === 'emailVerification.error.rateLimited' && retryAt ? (
            // Once the wait is over the line says so, and the button opens again.
            <Notice tone="danger" className="tabular-nums">
              {waitingToRetry && retryIn !== null
                ? t('emailVerification.error.rateLimitedWait', { time: formatCountdown(retryIn) })
                : waitingToRetry
                  ? t(errorKey)
                  : t('emailVerification.error.rateLimitOver')}
            </Notice>
          ) : errorKey ? (
            <Notice tone="danger">{t(errorKey)}</Notice>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy || waitingToRetry}>
              {busy ? t('auth.login.pleaseWait') : t(direct ? 'emailVerification.change.submitDirect' : 'emailVerification.change.submit')}
            </Button>
            <Button
              onClick={() => {
                setEditing(false);
                setErrorKey(null);
                setPassword('');
              }}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      ) : null}
    </Row>
  );
}
