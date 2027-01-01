/**
 * User queries — thin wrappers over the Drizzle client.
 *
 * These functions take a `DbClient` as their first argument and never read
 * from the environment or hold state, so they are trivially mockable in
 * route-level tests and re-usable across web / desktop / future CLI.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DbClient } from '../client.js';
import { isPgUniqueViolation } from '../pg-errors.js';
import { emailTokens, membershipRoles, memberships, roles, servers, users } from '../schema.js';
import { redeemInvite, type RedeemInviteError } from './invites.js';
import { EVERYONE_ROLE_NAME } from './roles.js';

export interface UserRow {
  id: string;
  email: string | null;
  displayName: string;
  avatarUrl: string | null;
  bannerUrl: string | null;
  /** The language the account chose; null = follow the browser (0048). */
  locale: string | null;
  isGuest: boolean;
  guestKey: string | null;
  statusText: string | null;
  bio: string | null;
  /** The handle, lowercase; null = none chosen (0050). */
  username: string | null;
  /** Free-text pronouns; null = none (0050). */
  pronouns: string | null;
  /** The profile colour, `#rrggbb`; null = derived from the avatar (0050). */
  accentColor: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

/**
 * A user row without its two image columns — what every single-user read
 * here returns.
 *
 * security-review FILE-001: `avatar_url` / `banner_url` hold data URLs of
 * up to ~6 / ~8 MB (more as base64 text). A bare `select()` of a user row
 * pulled both out of Postgres into Node for callers that only wanted a
 * display name — the lobby resolved message authors that way, one full row
 * per author. Image bytes are read only by the queries that need them:
 * `getUserImages` (the owner's settings page), `getUserImageData` (the
 * image route) and `getUserStoredImageBytes` (the upload quota).
 */
export type UserRowWithoutImages = Omit<UserRow, 'avatarUrl' | 'bannerUrl'>;

/**
 * Explicit projection for {@link UserRowWithoutImages}. Listing the columns
 * also keeps `password_hash` out of these rows: a bare `select()` returned
 * it at runtime (UserRow merely did not declare it), and the settings pages
 * hand the row to client components.
 */
const userColumnsWithoutImages = {
  id: users.id,
  email: users.email,
  displayName: users.displayName,
  locale: users.locale,
  isGuest: users.isGuest,
  guestKey: users.guestKey,
  statusText: users.statusText,
  bio: users.bio,
  username: users.username,
  pronouns: users.pronouns,
  accentColor: users.accentColor,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
  deletedAt: users.deletedAt,
};

/**
 * Find an existing guest user by `guestKey`, or create one.
 *
 * Idempotent: the same `gid` always returns the same `UserRow` (or `null`
 * only if the DB call itself fails). The cookie's `gid` becomes the
 * `guestKey` — see `apps/web/lib/guest-session.ts` for the wire format.
 */
export async function findOrCreateGuestUser(
  db: DbClient,
  input: { guestKey: string; displayName: string; locale?: string; signupChannel?: 'oauth' }
): Promise<UserRowWithoutImages | null> {
  // Fast path: try the insert. On unique-constraint hit (returning guest),
  // fall through to the select.
  const baseValues = {
    displayName: input.displayName,
    isGuest: true as const,
    guestKey: input.guestKey,
    // Null unless the caller knows an explicit choice: a guest follows its
    // browser until it picks a language (0048).
    locale: input.locale ?? null,
    ...(input.signupChannel ? { signupChannel: input.signupChannel } : {}),
  };

  try {
    const inserted = await db
      .insert(users)
      .values(baseValues)
      .onConflictDoNothing({ target: users.guestKey })
      .returning(userColumnsWithoutImages);
    if (inserted.length > 0) {
      return inserted[0] ?? null;
    }
  } catch (err) {
    // Some Postgres clients raise on the conflict path rather than returning
    // an empty array. Fall through to the select.
    if (!isUniqueViolation(err)) throw err;
  }

  // security-review FILE-001: a returning guest may have uploaded an
  // avatar / banner — never pull those into a sign-in.
  const found = await db
    .select(userColumnsWithoutImages)
    .from(users)
    .where(eq(users.guestKey, input.guestKey))
    .limit(1);
  if (found.length === 0) {
    // The row was deleted between the conflict and the select (or the
    // schema isn't migrated). Return null so the caller can surface a
    // 503-ish error rather than masquerading as success.
    return null;
  }
  return found[0] ?? null;
}

/**
 * One user by id — soft-deleted rows included — WITHOUT the image columns
 * (security-review FILE-001, see {@link UserRowWithoutImages}). A caller
 * that renders the images reads them with {@link getUserImages}.
 */
export async function getUserById(db: DbClient, id: string): Promise<UserRowWithoutImages | null> {
  const found = await db.select(userColumnsWithoutImages).from(users).where(eq(users.id, id)).limit(1);
  return found[0] ?? null;
}

/**
 * The language a live account chose (0048), or null when it never chose
 * one, or the account is deleted or missing. One primary-key read of one
 * column: the web app runs it once per signed-in page render to pick the
 * page's language, so it must stay this cheap.
 */
export async function getUserLocale(db: DbClient, id: string): Promise<string | null> {
  const [row] = await db
    .select({ locale: users.locale })
    .from(users)
    .where(and(eq(users.id, id), isNull(users.deletedAt)))
    .limit(1);
  return row?.locale ?? null;
}

/**
 * Save (or clear, with null) the language an account chose. The caller
 * validates the code against the installed languages; this only stores
 * it. Returns the stored value, or undefined when no live account has
 * that id.
 */
export async function setUserLocale(
  db: DbClient,
  id: string,
  locale: string | null
): Promise<string | null | undefined> {
  const [row] = await db
    .update(users)
    .set({ locale, updatedAt: new Date() })
    .where(and(eq(users.id, id), isNull(users.deletedAt)))
    .returning({ locale: users.locale });
  return row ? row.locale : undefined;
}

/**
 * Whether a user row exists (soft-deleted rows included, like
 * getUserById). security-review FILE-001: existence checks used to load
 * the whole row, image data URLs and all.
 */
export async function userExists(db: DbClient, id: string): Promise<boolean> {
  const found = await db.select({ id: users.id }).from(users).where(eq(users.id, id)).limit(1);
  return found.length > 0;
}

/**
 * The stored avatar / banner values themselves (data URLs or legacy https
 * URLs). Only for the owner's own profile settings page, which previews and
 * re-crops them; everything else links the image route
 * (`/api/users/{id}/{avatar|banner}`) instead. Null when the user does not
 * exist. security-review FILE-001.
 */
export async function getUserImages(
  db: DbClient,
  id: string
): Promise<{ avatarUrl: string | null; bannerUrl: string | null } | null> {
  const found = await db
    .select({ avatarUrl: users.avatarUrl, bannerUrl: users.bannerUrl })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  return found[0] ?? null;
}

export async function getUserCredentialsByEmail(
  db: DbClient,
  email: string
): Promise<{ id: string; email: string; displayName: string; passwordHash: string | null; deletedAt: Date | null } | null> {
  const [found] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      passwordHash: users.passwordHash,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()))
    .limit(1);
  if (!found?.email) return null;
  return { ...found, email: found.email };
}

export interface UserCredentials {
  id: string;
  email: string | null;
  displayName: string;
  passwordHash: string | null;
  isGuest: boolean;
  deletedAt: Date | null;
}

export async function getUserCredentialsById(
  db: DbClient,
  id: string
): Promise<UserCredentials | null> {
  const [found] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      passwordHash: users.passwordHash,
      isGuest: users.isGuest,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  return (found as UserCredentials | undefined) ?? null;
}

/**
 * Replace a password only if the credential verified by the caller is still
 * current. In the same transaction it drops the account's live email
 * `change` and `reset` challenges (docs/EMAIL.md §4.1): an email change
 * someone started with the old password must not survive the password
 * change that was meant to throw them out.
 */
export async function replaceUserPasswordHash(
  db: DbClient,
  input: { userId: string; currentPasswordHash: string; newPasswordHash: string },
  now: Date = new Date()
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(users)
      .set({ passwordHash: input.newPasswordHash, updatedAt: now })
      .where(and(
        eq(users.id, input.userId),
        eq(users.passwordHash, input.currentPasswordHash)
      ))
      .returning({ id: users.id });
    if (updated.length !== 1) return false;
    await tx
      .delete(emailTokens)
      .where(and(
        eq(emailTokens.userId, input.userId),
        isNull(emailTokens.consumedAt),
        inArray(emailTokens.purpose, ['change', 'reset'])
      ));
    return true;
  });
}

export type CreateLocalAccountError =
  | 'email_exists'
  | 'server_unavailable'
  | 'not_found'
  | 'expired'
  | 'exhausted'
  | 'already_member'
  | 'no_everyone_role'
  | 'banned'
  // security-review AUTHZ-004: the server holds newcomers for approval
  // (redeemInvite filed or found a join request instead of a membership).
  // The register route refuses an approval policy before it gets here; a
  // policy change racing the registration lands here and rolls back.
  | 'approval_required';

export type CreateLocalAccountResult =
  | { ok: true; user: { id: string; email: string; displayName: string }; serverId: string }
  | { ok: false; error: CreateLocalAccountError };

class LocalAccountRegistrationError extends Error {
  constructor(readonly reason: CreateLocalAccountError) {
    super(reason);
    this.name = 'LocalAccountRegistrationError';
  }
}

/** Create the credential and its first membership as one atomic operation. */
export async function createLocalAccount(
  db: DbClient,
  input: {
    email: string;
    displayName: string;
    passwordHash: string;
    serverId?: string;
    inviteCode?: string;
    /** docs/EMAIL.md §4.2 — 'invite' when an invite code is used, else 'open'. */
    signupChannel?: 'open' | 'invite';
  }
): Promise<CreateLocalAccountResult> {
  try {
    return await db.transaction(async (tx) => {
      const executor = tx as unknown as DbClient;
      const email = input.email.trim().toLowerCase();
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lobbyforge:register:${email}`}))`);

      const [user] = await tx
        .insert(users)
        .values({
          email,
          displayName: input.displayName.trim(),
          passwordHash: input.passwordHash,
          isGuest: false,
          signupChannel: input.signupChannel ?? (input.inviteCode ? 'invite' : 'open'),
        })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id, email: users.email, displayName: users.displayName });
      if (!user?.email) throw new LocalAccountRegistrationError('email_exists');

      if (input.inviteCode) {
        const redeemed = await redeemInvite(executor, input.inviteCode, user.id);
        if (!redeemed.ok) {
          // A held join (the approval queue) is not a registration: the
          // throw rolls back the account AND the join request together.
          const held =
            redeemed.error === 'pending_approval' ||
            redeemed.error === 'join_rejected' ||
            redeemed.error === 'join_request_limit';
          throw new LocalAccountRegistrationError(
            held ? 'approval_required' : (redeemed.error as RedeemInviteError)
          );
        }
        return { ok: true as const, user: { ...user, email: user.email }, serverId: redeemed.serverId };
      }

      if (!input.serverId) throw new LocalAccountRegistrationError('server_unavailable');
      const [server] = await tx
        .select({ id: servers.id })
        .from(servers)
        .where(and(eq(servers.id, input.serverId), isNull(servers.deletedAt)))
        .limit(1);
      if (!server) throw new LocalAccountRegistrationError('server_unavailable');

      const [everyone] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.serverId, server.id), eq(roles.name, EVERYONE_ROLE_NAME)))
        .limit(1);
      if (!everyone) throw new LocalAccountRegistrationError('no_everyone_role');

      const [membership] = await tx
        .insert(memberships)
        .values({ serverId: server.id, userId: user.id, roleId: everyone.id })
        .returning({ id: memberships.id });
      if (!membership) throw new LocalAccountRegistrationError('server_unavailable');
      await tx.insert(membershipRoles).values({ membershipId: membership.id, roleId: everyone.id });

      return { ok: true as const, user: { ...user, email: user.email }, serverId: server.id };
    });
  } catch (error) {
    if (error instanceof LocalAccountRegistrationError) {
      return { ok: false, error: error.reason };
    }
    throw error;
  }
}

/**
 * Mark a user as soft-deleted. Used when a guest wants to "forget" their
 * identity. Idempotent: deleting a user that is already deleted is a no-op.
 */
export async function softDeleteUser(db: DbClient, id: string, now: Date = new Date()): Promise<void> {
  await db
    .update(users)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(users.id, id));
}

/**
 * Update the user's avatar URL. The caller is responsible for producing a
 * data URL (e.g. from a cropper) or an absolute storage URL.
 *
 * security-review FILE-001: bumps `avatar_version`, which the image
 * route's cache token is built from (`userImageRefSql`) — this function and
 * updateUserBanner are the only writers of the image columns, so they are
 * the only places a version moves. The row comes back without the image
 * columns (the banner is up to ~8 MB); the avatar is the value just written.
 */
export async function updateUserAvatar(
  db: DbClient,
  id: string,
  avatarUrl: string | null,
  now: Date = new Date()
): Promise<UserRowWithoutImages & { avatarUrl: string | null }> {
  const updated = await db
    .update(users)
    .set({ avatarUrl, avatarVersion: sql`${users.avatarVersion} + 1`, updatedAt: now })
    .where(eq(users.id, id))
    .returning(userColumnsWithoutImages);
  if (!updated[0]) {
    throw new Error(`User ${id} not found`);
  }
  return { ...updated[0], avatarUrl };
}

/**
 * Update the user's profile banner URL. The route layer validates accepted
 * image data URL types and size until this moves to object storage.
 *
 * security-review FILE-001: bumps `banner_version` (removal included — a
 * removed banner must not be served from a cached token), and returns the
 * row without the image columns; the banner is the value just written.
 */
export async function updateUserBanner(
  db: DbClient,
  id: string,
  bannerUrl: string | null,
  now: Date = new Date()
): Promise<UserRowWithoutImages & { bannerUrl: string | null }> {
  const updated = await db
    .update(users)
    .set({ bannerUrl, bannerVersion: sql`${users.bannerVersion} + 1`, updatedAt: now })
    .where(eq(users.id, id))
    .returning(userColumnsWithoutImages);
  if (!updated[0]) {
    throw new Error(`User ${id} not found`);
  }
  return { ...updated[0], bannerUrl };
}

/**
 * Update display name / status text / bio. Leaves the image versions alone
 * (security-review FILE-001: a status edit must not invalidate every
 * viewer's cached avatar), and returns the row without the image columns —
 * a status can be edited many times a minute, and each edit used to pull
 * both multi-MB data URLs back out of Postgres.
 */
/** The handle is someone else's (0050): the unique constraint refused the write. */
export class UsernameTakenError extends Error {
  readonly code = 'username_taken';
  constructor() {
    super('That username is taken.');
    this.name = 'UsernameTakenError';
  }
}

export async function updateUserProfile(
  db: DbClient,
  id: string,
  input: {
    displayName?: string;
    statusText?: string | null;
    bio?: string | null;
    username?: string | null;
    pronouns?: string | null;
    accentColor?: string | null;
  },
  now: Date = new Date()
): Promise<UserRowWithoutImages> {
  const values: Partial<typeof users.$inferInsert> = { updatedAt: now };
  if (input.displayName !== undefined) values.displayName = input.displayName.trim();
  if (input.statusText !== undefined) values.statusText = input.statusText?.trim() || null;
  if (input.bio !== undefined) values.bio = input.bio?.trim() || null;
  // The route normalises and validates these; lowercasing here as well keeps
  // the unique constraint case-insensitive for every caller.
  if (input.username !== undefined) values.username = input.username?.trim().toLowerCase() || null;
  if (input.pronouns !== undefined) values.pronouns = input.pronouns?.trim() || null;
  if (input.accentColor !== undefined) values.accentColor = input.accentColor?.trim().toLowerCase() || null;
  let updated: UserRowWithoutImages[];
  try {
    updated = await db.update(users).set(values).where(eq(users.id, id)).returning(userColumnsWithoutImages);
  } catch (err) {
    if (values.username && isUniqueViolation(err)) throw new UsernameTakenError();
    throw err;
  }
  if (!updated[0]) throw new Error(`User ${id} not found`);
  return updated[0];
}

/**
 * Is this handle free for `userId`? True when nobody has it or `userId`
 * already does. Advisory — the unique constraint is what decides.
 */
export async function isUsernameAvailable(db: DbClient, username: string, userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username.trim().toLowerCase()))
    .limit(1);
  return !rows[0] || rows[0].id === userId;
}

// Postgres unique_violation (23505), also when Drizzle wraps the driver error.
const isUniqueViolation = isPgUniqueViolation;

// Internal helper exposed for tests that need to verify the unique-violation
// detection without going through the Drizzle error shape.
export const __test__ = { isUniqueViolation };

// Suppress unused import warning for `sql` if tree-shaken out.
export const __sql = sql;
