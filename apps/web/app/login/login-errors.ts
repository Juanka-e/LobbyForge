import type { Translator } from '@/lib/i18n/core';
import { signUpRefusalKey } from './_official/auth-errors';

/**
 * Message keys for the `?error=` codes the auth routes redirect to
 * `/login` with (Google OAuth callback, session recording). Shared by the
 * self-hosted sign-in and the official hub's. Only KNOWN codes are shown —
 * the query value itself is never reflected into the page.
 */
const LOGIN_ERROR_KEYS: Record<string, string> = {
  registration_closed: 'auth.login.error.registrationClosed',
  oauth_failed: 'auth.login.error.oauthFailed',
  oauth_not_configured: 'auth.login.error.oauthNotConfigured',
  state_mismatch: 'auth.login.error.stateMismatch',
  missing_params: 'auth.login.error.missingParams',
  session_unavailable: 'auth.login.error.sessionUnavailable',
};

export function loginErrorKey(code: string | undefined): string | undefined {
  return code && Object.hasOwn(LOGIN_ERROR_KEYS, code) ? LOGIN_ERROR_KEYS[code] : undefined;
}

/**
 * Whole minutes to wait after a 429 (`retryAfter` seconds in the body of
 * the rate limiters and the per-account sign-in limit), at least one.
 */
export function retryAfterMinutes(retryAfterSeconds: unknown): number {
  const seconds = Number(retryAfterSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 60) : 1;
}

interface RefusalBody {
  error?: string;
  /** Why, for the refusals a person can do something about. */
  code?: string;
  retryAfter?: number;
}

/** The reasons the register and guest routes name. */
const REFUSAL_KEYS: Record<string, string> = {
  invite_invalid: 'auth.login.error.invite',
  registration_closed: 'auth.login.error.registrationClosed',
  local_accounts_disabled: 'auth.login.error.localAccountsDisabled',
  approval_required: 'auth.login.error.approvalRequired',
  not_permitted: 'auth.login.error.notPermitted',
  guest_disabled: 'auth.login.error.guestDisabled',
};

function refusalKey(body: RefusalBody): string | undefined {
  return body.code && Object.hasOwn(REFUSAL_KEYS, body.code) ? REFUSAL_KEYS[body.code] : undefined;
}

const waitMessage = (t: Translator, body: RefusalBody) =>
  t('auth.login.error.rateLimited', { minutes: retryAfterMinutes(body.retryAfter) });

/** Why a self-hosted sign-in was refused, in the viewer's language. */
export function signInRefusal(t: Translator, status: number, body: RefusalBody): string {
  if (status === 429) return waitMessage(t, body);
  if (status === 400 || status === 401) return t('auth.official.error.invalidCredentials');
  if (status === 503) return t('auth.login.error.sessionUnavailable');
  return t('auth.login.signInFailed');
}

/** Why a self-hosted sign-up was refused. */
export function signUpRefusal(t: Translator, status: number, body: RefusalBody): string {
  if (status === 429) return waitMessage(t, body);
  const known = signUpRefusalKey(status, body.error);
  if (known) return t(known);
  const reason = refusalKey(body);
  if (reason) return t(reason);
  if (status === 403) return t('auth.login.error.registrationClosed');
  if (status === 503) return t('auth.official.error.signUpUnavailable');
  return t('auth.login.registerFailed');
}

/** Why joining as a guest was refused. */
export function guestRefusal(t: Translator, status: number, body: RefusalBody): string {
  if (status === 429) return waitMessage(t, body);
  const reason = refusalKey(body);
  if (reason) return t(reason);
  if (status === 503) return t('auth.login.error.sessionUnavailable');
  return t('auth.login.guestFailed');
}
