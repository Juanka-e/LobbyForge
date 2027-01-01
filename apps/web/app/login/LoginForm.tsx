'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import type { Route } from 'next';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CaptchaField } from '@/components/captcha/CaptchaField';
import { reportFormValidity } from '@/components/captcha/form-validity';
import { useCaptchaGate } from '@/components/captcha/useCaptchaGate';
import { useT } from '@/lib/i18n/client';
import { Button } from '@/components/ui/Button';
import { Field, PasswordInput, TextInput } from '@/components/ui/Controls';
import { Notice } from '@/components/ui/Page';
import { FOCUS_RING, linkClass } from '@/components/ui/styles';
import AuthDivider from './AuthDivider';
import { completeDesktopHandoff } from './desktop-handoff';
import { guestRefusal, signInRefusal, signUpRefusal } from './login-errors';

type RegistrationMode = 'open' | 'invite_only' | 'closed';

export default function LoginForm({
  guestEnabled,
  registrationMode,
  initialInviteCode,
  initialMode = 'login',
  desktopLoginState,
  nextPath = '/lobby',
}: {
  guestEnabled: boolean;
  registrationMode: RegistrationMode;
  initialInviteCode: string;
  /** Deep-link start mode (/register and ?mode=register land on the tab). */
  initialMode?: 'login' | 'register';
  /** Native shell's pending handoff state (?desktopLoginState=...). */
  desktopLoginState?: string;
  /** Where to go once signed in — `?next=`, already checked by the page. */
  nextPath?: string;
}) {
  const t = useT();
  const router = useRouter();
  const canRegister = registrationMode !== 'closed';
  const inviteOnly = registrationMode === 'invite_only';
  const [mode, setMode] = useState<'login' | 'register'>(
    initialMode === 'register' && canRegister ? 'register' : 'login'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [accountDisplayName, setAccountDisplayName] = useState('');
  const [guestDisplayName, setGuestDisplayName] = useState('');
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The form being sent, or last sent: its button waits, its message shows. */
  const [activeForm, setActiveForm] = useState<'account' | 'guest'>('account');
  // Bot protection (docs/CAPTCHA.md §6). Sign-in is adaptive: nothing is
  // fetched or shown until the server answers `captcha_required`. Sign-up
  // is bound to its surface — an invite code makes it `invite_register`.
  const accountGate = useCaptchaGate({
    surface: mode === 'login' ? 'login' : inviteCode.trim() ? 'invite_register' : 'register',
    prefetch: mode === 'register',
  });
  // The guest form's widget appears once someone uses that form, so a
  // sign-up page never shows two challenges at once.
  const guestGate = useCaptchaGate({ surface: 'guest', prefetch: guestEnabled, deferred: true });

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // noValidate: the captcha checkbox must not block the send (form-validity.ts).
    if (!reportFormValidity(event.currentTarget)) return;
    setBusy(true);
    setActiveForm('account');
    setError(null);
    const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
    const payload = mode === 'login'
      ? { email: email.trim(), password }
      : {
          email: email.trim(),
          password,
          displayName: accountDisplayName.trim(),
          ...(inviteCode.trim() ? { inviteCode: inviteCode.trim() } : {}),
        };
    const result = await accountGate.submit((fields) =>
      fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, ...fields }),
      })
    );
    if (result.kind !== 'response') {
      setError(t(result.kind === 'blocked' ? result.messageKey : 'captcha.error.network'));
      setBusy(false);
      return;
    }
    const { response } = result;
    const body = result.body as { error?: string; retryAfter?: number };
    if (!response.ok) {
      // In words, in the viewer's language: the routes answer in English.
      setError(mode === 'login' ? signInRefusal(t, response.status, body) : signUpRefusal(t, response.status, body));
      setBusy(false);
      return;
    }
    // Desktop browser-login flow (?desktopLoginState=...) — see
    // desktop-handoff.ts. If minting fails, fall through to the web path.
    if (
      desktopLoginState &&
      (await completeDesktopHandoff({ email: email.trim(), password, state: desktopLoginState }))
    ) {
      return;
    }
    // Signing up with an invite has used it: back on its page there would be
    // nothing left to accept, so go to the community it opened.
    const joined = mode === 'register' && inviteCode.trim() ? (result.body as { serverId?: string }).serverId : undefined;
    router.replace((joined ? `/lobby?server=${encodeURIComponent(joined)}` : nextPath) as Route);
    router.refresh();
  }

  async function submitGuest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reportFormValidity(event.currentTarget)) return;
    setBusy(true);
    setActiveForm('guest');
    setError(null);
    const result = await guestGate.submit((fields) =>
      fetch('/api/auth/guest', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          displayNameSeed: guestDisplayName.trim(),
          ...(inviteCode.trim() ? { inviteCode: inviteCode.trim() } : {}),
          ...fields,
        }),
      })
    );
    if (result.kind !== 'response') {
      setError(t(result.kind === 'blocked' ? result.messageKey : 'captcha.error.network'));
      setBusy(false);
      return;
    }
    const { response } = result;
    const body = result.body as { error?: string; retryAfter?: number };
    if (!response.ok) {
      setError(guestRefusal(t, response.status, body));
      setBusy(false);
      return;
    }
    router.replace(nextPath as Route);
    router.refresh();
  }

  function switchMode(next: 'login' | 'register') {
    setMode(next);
    setError(null);
    setPassword('');
  }

  const pleaseWait = t('auth.login.pleaseWait');

  return (
    <div className="grid gap-6">
      {canRegister ? (
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface-container p-1" role="tablist" aria-label={t('auth.login.tabsLabel')}>
          <ModeButton active={mode === 'login'} onClick={() => switchMode('login')}>{t('auth.login.signIn')}</ModeButton>
          <ModeButton active={mode === 'register'} onClick={() => switchMode('register')}>{t('auth.login.createAccount')}</ModeButton>
        </div>
      ) : null}

      <form onSubmit={submitAccount} noValidate className="grid gap-4">
        {mode === 'register' ? (
          <Field label={t('auth.login.displayName')}>
            {(ids) => (
              <TextInput
                {...ids}
                large
                value={accountDisplayName}
                onChange={(event) => setAccountDisplayName(event.target.value)}
                minLength={2}
                maxLength={48}
                required
                autoComplete="nickname"
                placeholder={t('auth.login.displayNamePlaceholder')}
              />
            )}
          </Field>
        ) : null}
        <Field label={t('auth.login.email')}>
          {(ids) => (
            <TextInput
              {...ids}
              large
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              maxLength={254}
              autoComplete="email"
            />
          )}
        </Field>
        <div>
          <Field label={t('auth.login.password')}>
            {(ids) => (
              <PasswordInput
                {...ids}
                large
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={mode === 'register' ? 12 : 1}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                placeholder={mode === 'register' ? t('auth.login.passwordPlaceholderNew') : undefined}
              />
            )}
          </Field>
          {mode === 'login' ? (
            <p className="mt-2 text-sm">
              <Link href="/forgot-password" className={linkClass}>
                {t('auth.login.forgotPassword')}
              </Link>
            </p>
          ) : null}
        </div>
        {mode === 'register' && (inviteOnly || initialInviteCode) ? (
          <InviteField value={inviteCode} onChange={setInviteCode} required={inviteOnly} />
        ) : null}
        <CaptchaField gate={accountGate} />
        {error && activeForm === 'account' ? <Notice tone="danger" role="alert">{error}</Notice> : null}
        {/* Never disabled for an empty field: the browser says what is missing. */}
        <Button type="submit" variant="primary" size="lg" disabled={busy} aria-busy={busy || undefined} className="w-full">
          {busy && activeForm === 'account' ? pleaseWait : mode === 'login' ? t('auth.login.signIn') : t('auth.login.createAccount')}
        </Button>
      </form>

      {guestEnabled ? (
        <>
          <AuthDivider>{t('auth.login.orGuest')}</AuthDivider>
          <form onSubmit={submitGuest} onFocus={guestGate.engage} noValidate className="grid gap-4">
            <Field label={t('auth.login.guestDisplayName')}>
              {(ids) => (
                <TextInput
                  {...ids}
                  large
                  value={guestDisplayName}
                  onChange={(event) => setGuestDisplayName(event.target.value)}
                  minLength={2}
                  maxLength={48}
                  required
                  autoComplete="nickname"
                  placeholder={t('auth.login.displayNamePlaceholder')}
                />
              )}
            </Field>
            {inviteOnly ? <InviteField value={inviteCode} onChange={setInviteCode} required /> : null}
            <CaptchaField gate={guestGate} />
            {error && activeForm === 'guest' ? <Notice tone="danger" role="alert">{error}</Notice> : null}
            <Button type="submit" size="lg" disabled={busy} aria-busy={busy || undefined} className="w-full">
              {busy && activeForm === 'guest' ? pleaseWait : t('auth.login.continueAsGuest')}
            </Button>
          </form>
        </>
      ) : null}
    </div>
  );
}

function ModeButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`h-9 rounded-md px-3 text-sm font-medium transition-colors duration-150 ${
        active ? 'bg-background text-text-primary' : 'text-text-secondary hover:text-text-primary'
      } ${FOCUS_RING}`}
    >
      {children}
    </button>
  );
}

function InviteField({ value, onChange, required }: { value: string; onChange: (value: string) => void; required: boolean }) {
  const t = useT();
  return (
    <Field label={required ? t('auth.login.inviteCode') : t('auth.login.inviteCodeOptional')}>
      {(ids) => (
        <TextInput
          {...ids}
          large
          value={value}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
          minLength={required ? 6 : undefined}
          maxLength={16}
          required={required}
          autoComplete="off"
          className="font-mono"
        />
      )}
    </Field>
  );
}
