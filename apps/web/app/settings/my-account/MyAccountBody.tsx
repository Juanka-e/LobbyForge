'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { UserRowWithoutImages } from '@lobbyforge/db';
import { Avatar } from '@/components/Avatar';
import { ChangePasswordModal } from '@/components/modals/ChangePasswordModal';
import { Button } from '@/components/ui/Button';
import { Notice, PageHeader, Row, Rows, Section } from '@/components/ui/Page';
import { buttonClass, linkClass } from '@/components/ui/styles';
import { retryAfterMinutes } from '@/app/login/login-errors';
import { useT } from '@/lib/i18n/client';
import { rich } from '@/lib/i18n/rich';
import AccountEmailSection from './AccountEmailSection';

/** What the page says after the dialog closed on a successful change. */
type PasswordNotice = 'changed' | 'sessionsNotRevoked';


/** Why a password change was refused, by the route's `code`. */
const PASSWORD_REFUSAL_KEYS: Readonly<Record<string, string>> = {
  wrong_current_password: 'settings.account.security.wrongCurrent',
  same_password: 'settings.account.security.samePassword',
  password_too_short: 'settings.account.security.tooShort',
  password_changed_elsewhere: 'settings.account.security.changedElsewhere',
};

export default function MyAccountBody({
  user,
  avatarUrl = null,
  signedIn,
}: {
  user: UserRowWithoutImages | null;
  avatarUrl?: string | null;
  signedIn: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [passwordNotice, setPasswordNotice] = useState<PasswordNotice | null>(null);

  async function changePassword(input: { currentPassword: string; newPassword: string }) {
    const response = await fetch('/api/auth/password', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string; code?: string; warning?: string; retryAfter?: number };
    // Too many wrong current passwords (per-user limit): say how long.
    if (response.status === 429) {
      throw new Error(t('auth.login.error.rateLimited', { minutes: retryAfterMinutes(body.retryAfter) }));
    }
    if (!response.ok) {
      // Said in the account's language, never the route's English text.
      const key = PASSWORD_REFUSAL_KEYS[body.code ?? ''] ?? 'settings.account.security.changeFailed';
      throw new Error(t(key));
    }
    // security-review AUTH-001 follow-up: the password is changed even when
    // the other sessions could not be signed out. That is a success with a
    // warning — shown in the viewer's language — never a failure that
    // invites a retry with the now-old password.
    setPasswordNotice(body.warning === 'sessions_not_revoked' ? 'sessionsNotRevoked' : 'changed');
  }

  async function signOut() {
    setSigningOut(true);
    setAccountError(null);
    const response = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => null);
    if (!response?.ok) {
      setAccountError(t('settings.account.session.signOutFailed'));
      setSigningOut(false);
      return;
    }
    router.replace('/login');
    router.refresh();
  }

  if (!signedIn || !user) {
    return <PageHeader title={t('settings.nav.user.account')} description={t('settings.account.signedOut')} />;
  }

  return (
    <>
      <PageHeader title={t('settings.nav.user.account')} description={t('settings.account.description')} />

      <Section title={t('settings.account.identity.title')}>
        <div className="flex items-center gap-4 pb-1">
          <Avatar
            userId={user.id}
            name={user.displayName}
            avatarUrl={avatarUrl}
            locale={t.locale}
            size={56}
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[0.9375rem] font-semibold text-text-primary">{user.displayName}</p>
            <p className="truncate text-[0.8125rem] leading-5 text-text-muted">
              {user.username ? `@${user.username} · ` : ''}
              {t(user.isGuest ? 'settings.account.identity.guest' : 'settings.account.identity.local')}
            </p>
          </div>
          <Link href="/settings/profile" className={buttonClass('secondary', 'sm')}>
            {t('settings.account.identity.editProfile')}
          </Link>
        </div>
        {user.isGuest ? <Notice className="mt-4">{t('settings.account.identity.guestNote')}</Notice> : null}
      </Section>

      {/* EMAIL.md §4.3: the address, its verification and "Change email".
          `#email` is where every "Change email" link lands. */}
      {user.isGuest ? null : (
        <Section id="email" title={t('settings.account.security.title')}>
          <Rows>
            <AccountEmailSection email={user.email} />
            <Row
              label={t('settings.account.security.password')}
              hint={t('settings.account.security.passwordHint')}
              control={
                <Button
                  size="sm"
                  aria-label={t('settings.account.security.changePassword')}
                  onClick={() => {
                    setPasswordNotice(null);
                    setPasswordOpen(true);
                  }}
                >
                  {t('settings.account.security.change')}
                </Button>
              }
            >
              {passwordNotice === 'changed' ? (
                <Notice tone="success" className="mt-3">
                  {t('settings.account.security.changed')}
                </Notice>
              ) : passwordNotice === 'sessionsNotRevoked' ? (
                <Notice tone="warning" role="alert" className="mt-3">
                  {rich(t('settings.account.security.changedSessionsNotRevoked'), {
                    link: (
                      <a href="/settings/active-sessions" className={linkClass}>
                        {t('settings.nav.user.sessions')}
                      </a>
                    ),
                  })}
                </Notice>
              ) : null}
            </Row>
          </Rows>
        </Section>
      )}

      <Section title={t('settings.account.session.title')}>
        <Rows>
          <Row
            label={t('settings.account.session.others')}
            hint={t('settings.account.session.othersHint')}
            control={
              <Link href="/settings/active-sessions" className={buttonClass('secondary', 'sm')}>
                {t('settings.account.session.open')}
              </Link>
            }
          />
          <Row
            label={t('settings.account.session.signOut')}
            hint={t(user.isGuest ? 'settings.account.session.signOutGuestHint' : 'settings.account.session.signOutHint')}
            control={
              <Button size="sm" variant="danger" disabled={signingOut} onClick={() => void signOut()}>
                {t(signingOut ? 'settings.account.session.signingOut' : 'settings.account.session.signOut')}
              </Button>
            }
          >
            {accountError ? (
              <Notice tone="danger" className="mt-3">
                {accountError}
              </Notice>
            ) : null}
          </Row>
        </Rows>
      </Section>

      <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} onSave={changePassword} />
    </>
  );
}
