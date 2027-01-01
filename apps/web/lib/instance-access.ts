import {
  getEffectiveInstanceAccessSettings,
  getInviteMetadata,
  type DbClient,
  type InstanceAccessSettings,
} from '@lobbyforge/db';

export type GuestRegistrationAccess =
  | { ok: true; settings: InstanceAccessSettings }
  | { ok: false; status: 400 | 403; error: string; code: 'guest_disabled' | 'registration_closed' | 'invite_invalid' };

export async function authorizeGuestRegistration(
  db: DbClient,
  input: { existingUserId?: string | null; inviteCode?: string }
): Promise<GuestRegistrationAccess> {
  const settings = await getEffectiveInstanceAccessSettings(db);
  if (!settings.guestAccessEnabled) {
    return { ok: false, status: 403, error: 'Guest access is disabled on this instance.', code: 'guest_disabled' };
  }

  if (input.existingUserId) return { ok: true, settings };
  if (settings.registrationMode === 'closed') {
    return { ok: false, status: 403, error: 'New registrations are closed on this instance.', code: 'registration_closed' };
  }
  if (settings.registrationMode !== 'invite_only') return { ok: true, settings };

  const code = input.inviteCode?.trim().toUpperCase();
  if (!code || !/^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{12}$/.test(code)) {
    return { ok: false, status: 400, error: 'Invite is unavailable.', code: 'invite_invalid' };
  }
  const invite = await getInviteMetadata(db, code);
  if (!invite || invite.isExpired || invite.isExhausted) {
    return { ok: false, status: 403, error: 'Invite is unavailable.', code: 'invite_invalid' };
  }
  return { ok: true, settings };
}
