import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DisplayNameSchema } from '@lobbyforge/core';
import {
  createLocalAccount,
  getEffectiveInstanceAccessSettings,
  getInviteMetadata,
  getInstanceBootstrapStatus,
  getServerAccessPolicy,
  serverPolicyRegistrationRefusal,
} from '@lobbyforge/db';
import { getDb } from '@/lib/db';
import { guardCaptchaSurface } from '@/lib/captcha/guard';
import { CaptchaBodyFields } from '@/lib/captcha/types';
import { isOfficialDeployment } from '@/lib/deployment-mode';
import { buildGuestSessionCookie, createGuestIdentity } from '@/lib/guest-session';
import { getSessionSecret } from '@/lib/api-auth';
import { normalizeInviteCode } from '@/lib/invite-code';
import { createOfficialAccount } from '@/lib/official-account';
import { isDisposableEmail } from '@/lib/mail/disposable';
import { resolveMailSettings } from '@/lib/mail/settings';
import { preferredMailLocale } from '@/lib/mail/templates';
import { maybeStartSignupVerification } from '@/lib/mail/verification';
import { hashPassword } from '@/lib/password';
import { withApiSecurity } from '@/lib/security-headers';
import { recordSession } from '@/lib/session-tracker';
import { notifyMemberJoined } from '@/lib/bots/welcome';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const RegisterSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  displayName: DisplayNameSchema,
  password: z.string().min(12, 'Password must be at least 12 characters.').max(128),
  inviteCode: z.string().trim().max(16).optional(),
  // Bot protection (docs/CAPTCHA.md §4.3): token, provider, form token, honeypot.
  ...CaptchaBodyFields,
}).strict();

type RegisterInput = z.infer<typeof RegisterSchema>;

async function handlePost(req: Request): Promise<NextResponse> {
  const parsed = RegisterSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid registration payload.' },
      { status: 400 }
    );
  }

  // Disposable addresses (docs/EMAIL.md §4.5), when the admin blocks them —
  // before the challenge, so a refused address does not spend a solved one.
  if (await disposableRefused(parsed.data.email)) {
    return NextResponse.json({ error: 'disposable_email' }, { status: 400 });
  }

  // Bot protection, before any account work or password hashing (§4.4).
  // The official hub has no invite sign-up: always `register`.
  if (isOfficialDeployment()) {
    const refused = await guardCaptchaSurface(req, parsed.data, 'register');
    if (refused) return refused;
    return registerOfficialAccount(req, parsed.data);
  }

  const settings = await getEffectiveInstanceAccessSettings(getDb());
  if (settings.registrationMode === 'closed') {
    return NextResponse.json({ error: 'New registrations are closed.', code: 'registration_closed' }, { status: 403 });
  }

  // An invite code picks the `invite_register` surface — which can only ADD
  // protection: on an open instance (where @everyone may create unlimited
  // invites) an invite sign-up is challenged when `register` OR
  // `invite_register` is on; only an invite-only instance lets
  // `invite_register` alone decide (docs/CAPTCHA.md §2).
  const refused = await guardCaptchaSurface(req, parsed.data, parsed.data.inviteCode ? 'invite_register' : 'register', {
    registrationMode: settings.registrationMode,
  });
  if (refused) return refused;

  const rawInviteCode = parsed.data.inviteCode || '';
  const inviteCode = rawInviteCode ? normalizeInviteCode(rawInviteCode) : null;
  if (rawInviteCode && !inviteCode) {
    return NextResponse.json({ error: 'A valid invite code is required.', code: 'invite_invalid' }, { status: 400 });
  }
  if (settings.registrationMode === 'invite_only' && !inviteCode) {
    return NextResponse.json({ error: 'A valid invite code is required.', code: 'invite_invalid' }, { status: 400 });
  }

  const setup = await getInstanceBootstrapStatus(getDb());
  if (!setup.bootstrapComplete || (!inviteCode && !setup.firstServerId)) {
    return NextResponse.json({ error: 'Community registration is unavailable.' }, { status: 503 });
  }

  const invite = inviteCode ? await getInviteMetadata(getDb(), inviteCode) : null;
  if (inviteCode && (!invite || invite.isExpired || invite.isExhausted)) {
    return NextResponse.json({ error: 'Invite is unavailable.', code: 'invite_invalid' }, { status: 403 });
  }
  const targetServerId = invite?.serverId ?? setup.firstServerId;
  if (!targetServerId) {
    return NextResponse.json({ error: 'Community registration is unavailable.' }, { status: 503 });
  }
  // The server's SAVED policy (none saved refuses nothing — and neither do
  // the defaults the settings page shows for it, so saving them unchanged
  // keeps registration as it was). An approval policy refuses: a local
  // account is not created for a join a moderator may reject. Guests and
  // existing accounts ask through an invite or the lobby, which file a
  // join request (the approval queue).
  const refusal = serverPolicyRegistrationRefusal(await getServerAccessPolicy(getDb(), targetServerId), {
    hasInvite: inviteCode !== null,
  });
  if (refusal === 'local_accounts_disabled') {
    return NextResponse.json({ error: 'New local accounts are disabled for this community.', code: 'local_accounts_disabled' }, { status: 403 });
  }
  if (refusal === 'approval_required') {
    return NextResponse.json({ error: 'Administrator approval is required before registration.', code: 'approval_required' }, { status: 403 });
  }
  if (refusal === 'invite_required') {
    return NextResponse.json({ error: 'A valid invite code is required.', code: 'invite_invalid' }, { status: 403 });
  }

  const passwordHash = await hashPassword(parsed.data.password);
  const result = await createLocalAccount(getDb(), {
    email: parsed.data.email,
    displayName: parsed.data.displayName,
    passwordHash,
    ...(inviteCode ? { inviteCode } : { serverId: setup.firstServerId! }),
    // docs/EMAIL.md §4.2: verification restricts an account only when its
    // sign-up channel is in scope (an invite is already a gate).
    signupChannel: inviteCode ? 'invite' : 'open',
  });
  if (!result.ok) {
    if (result.error === 'email_exists') {
      return NextResponse.json({ error: 'An account with this email already exists.' }, { status: 409 });
    }
    if (result.error === 'banned') {
      return NextResponse.json({ error: 'Registration is not permitted for this community.', code: 'not_permitted' }, { status: 403 });
    }
    if (result.error === 'not_found' || result.error === 'expired' || result.error === 'exhausted') {
      return NextResponse.json({ error: 'Invite is unavailable.', code: 'invite_invalid' }, { status: 403 });
    }
    return NextResponse.json({ error: 'Account could not be created.' }, { status: 409 });
  }

  // Bots milestone: registering joins a server — the Welcome Bot greets
  // the new member (never throws, so it cannot fail the registration).
  await notifyMemberJoined({ serverId: result.serverId, userId: result.user.id });
  const verificationEmailSent = await maybeStartSignupVerification(
    { id: result.user.id, email: result.user.email, locale: await preferredMailLocale(req, null) },
    { invite: inviteCode !== null }
  );
  return signedInResponse(req, result.user, {
    user: result.user,
    serverId: result.serverId,
    ...(verificationEmailSent ? { verificationEmailSent } : {}),
  });
}

/**
 * The official hub: an account is created without joining a community —
 * there is none to join at sign-up (see `lib/official-account.ts`). The
 * instance registration policy above does not apply: it governs a
 * self-hosted community's membership, and the hub has no such policy
 * (Google sign-up on the hub is open for the same reason).
 */
async function registerOfficialAccount(req: Request, data: RegisterInput): Promise<NextResponse> {
  if (data.inviteCode) {
    return NextResponse.json({ error: 'Invite codes are redeemed after you sign in.' }, { status: 400 });
  }
  const passwordHash = await hashPassword(data.password);
  const result = await createOfficialAccount(getDb(), {
    email: data.email,
    displayName: data.displayName,
    passwordHash,
    // The hub has no invite sign-up: every hub account is an open one.
    signupChannel: 'open',
  });
  if (!result.ok) {
    return NextResponse.json({ error: 'An account with this email already exists.' }, { status: 409 });
  }
  // Every hub sign-up is an open sign-up (scope `open_register`).
  const verificationEmailSent = await maybeStartSignupVerification(
    { id: result.user.id, email: result.user.email, locale: await preferredMailLocale(req, null) },
    { invite: false }
  );
  return signedInResponse(req, result.user, { user: result.user, ...(verificationEmailSent ? { verificationEmailSent } : {}) });
}

/**
 * Is this address on a disposable domain the instance refuses
 * (`disposable_email_block`)? Never throws: unreadable settings refuse
 * nothing (the default is off).
 */
async function disposableRefused(email: string): Promise<boolean> {
  try {
    const settings = await resolveMailSettings();
    if (!settings.disposable.block) return false;
    return isDisposableEmail(email, { allow: settings.disposable.allow, block: settings.disposable.blockExtra });
  } catch {
    return false;
  }
}

async function signedInResponse(
  req: Request,
  user: { id: string; displayName: string },
  body: Record<string, unknown>
): Promise<NextResponse> {
  const seed = createGuestIdentity();
  const session = buildGuestSessionCookie(
    { gid: seed.gid, uid: user.id, name: user.displayName },
    getSessionSecret(),
    { secure: process.env.NODE_ENV === 'production' }
  );
  // beta-review (S7): awaited — the session must be listable (and so
  // revocable by a password change) before the cookie is handed out.
  // A failure only logs: this session belongs to the account being
  // created (no stolen-credential vector), and failing here would strand
  // a just-created account behind a 409 on retry.
  try {
    await recordSession(user.id, seed.gid, req);
  } catch (error) {
    console.error('[auth/register] session tracking failed', (error as Error).message);
  }
  return NextResponse.json(body, {
    status: 201,
    headers: { 'Set-Cookie': session.setCookieHeader, 'Cache-Control': 'no-store' },
  });
}

export const POST = withApiSecurity(handlePost, {
  allowedMethods: ['POST'],
  sessionRevocation: 'bypass',
  // Room for a CAPTCHA token (up to 4096 characters) next to the form.
  maxBodyBytes: 12 * 1024,
  rateLimit: { identifier: 'auth-local-register', config: { windowMs: 15 * 60_000, maxRequests: 5 } },
});
