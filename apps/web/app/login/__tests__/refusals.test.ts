import { describe, expect, it } from 'vitest';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import { createTranslator } from '@/lib/i18n/core';
import { guestRefusal, signInRefusal, signUpRefusal } from '../login-errors';

const tr = (() => {
  const props = providerPropsFor('tr');
  return createTranslator(props.locale, props.messages);
})();

describe('why signing in did not work', () => {
  it('says it in the viewer’s language, never with the server’s English text', () => {
    const body = { error: 'Internal server error' };
    for (const [refusal, key] of [
      [signInRefusal, 'auth.login.signInFailed'],
      [signUpRefusal, 'auth.login.registerFailed'],
      [guestRefusal, 'auth.login.guestFailed'],
    ] as const) {
      expect(refusal(tr, 500, body)).toBe(tr(key));
    }
    expect(signInRefusal(tr, 401, { error: 'Invalid credentials' })).toBe(tr('auth.official.error.invalidCredentials'));
  });

  it('tells how long to wait, and when the invite is the problem', () => {
    expect(signInRefusal(tr, 429, { retryAfter: 130 })).toBe(tr('auth.login.error.rateLimited', { minutes: 3 }));
    for (const refusal of [signUpRefusal, guestRefusal]) {
      expect(refusal(tr, 403, { error: 'Invite is unavailable.', code: 'invite_invalid' })).toBe(tr('auth.login.error.invite'));
    }
    expect(signUpRefusal(tr, 403, { error: 'Registration is closed' })).toBe(tr('auth.login.error.registrationClosed'));
    // Not "closed": there is something else to do about these.
    expect(signUpRefusal(tr, 403, { code: 'approval_required' })).toBe(tr('auth.login.error.approvalRequired'));
    expect(signUpRefusal(tr, 403, { code: 'local_accounts_disabled' })).toBe(tr('auth.login.error.localAccountsDisabled'));
    expect(guestRefusal(tr, 403, { code: 'guest_disabled' })).toBe(tr('auth.login.error.guestDisabled'));
  });
});
