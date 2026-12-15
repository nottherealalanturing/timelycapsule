import type { AuthResponse, PatchMeRequest, User } from '@tc/contracts';
import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { oauthAccounts, users } from '../../db/schema/index.js';
import { ApiError } from '../../lib/errors.js';
import { sendEmailChanged, sendNewDeviceAlert } from '../email/index.js';
import { logger } from '../../logger.js';
import { claimGhostRecipients } from './ghost-claim.js';
import { AccountChangedError, lockStillUnverified, quarantineUnverifiedAccount } from './quarantine.js';
import { claimGuestSession } from '../guest/index.js';
import {
  assertClientMayUseAccount,
  assertCreationOpen,
  assertCurrentClientWhenV2,
  v2Enabled,
  v2NotEnabled,
} from '../protocol/index.js';
import { verifyGoogleIdToken, type GoogleIdTokenPayload } from './google.js';
import {
  checkChangeEmailCode,
  consumeEmailVerifyCode,
  consumePasswordResetToken,
  invalidateOutstandingCodes,
  issueChangeEmailCode,
  issueEmailVerifyCode,
  issuePasswordResetToken,
  verifyPasswordResetToken,
} from './otp.js';
import { hashPassword, verifyPassword } from './password.js';
import {
  createSession,
  isNewDevice,
  revokeAllSessions,
  revokeOtherSessions,
  revokeSession,
  rotateRefreshToken,
  type DeviceMeta,
  type IssuedTokens,
} from './sessions.js';

type UserRow = typeof users.$inferSelect;

function toUserResponse(user: UserRow): User {
  return {
    id: user.id,
    email: user.email,
    pendingEmail: user.pendingEmail,
    displayName: user.displayName,
    handle: user.handle,
    avatarKey: user.avatarKey,
    birthday: user.birthday,
    timezone: user.timezone,
    locale: user.locale,
    status: user.status,
    emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    // Older wraps are served to older accounts only, never to a new-format one.
    hasPassword: Boolean(user.passwordHash),
    masterKeyWrap: user.cryptoVersion !== 'v2' && user.masterKeyWrap ? user.masterKeyWrap.toString('base64') : null,
    cryptoVersion: user.cryptoVersion as User['cryptoVersion'],
    createdAt: user.createdAt.toISOString(),
  };
}

/** While the new format is off, signup carries the two older wraps. Once it is on, it carries no key at all. */
function olderSignupWraps(
  input: { masterKeyWrap?: string; recoveryKeyWrap?: string },
  currentClient: boolean,
): { masterKeyWrap?: Buffer; recoveryKeyWrap?: Buffer } {
  if (v2Enabled()) {
    if (input.masterKeyWrap || input.recoveryKeyWrap) throw keyNotAccepted();
    return {};
  }
  if (!input.masterKeyWrap || !input.recoveryKeyWrap) {
    throw currentClient ? v2NotEnabled() : ApiError.validationFailed({ masterKeyWrap: 'Required', recoveryKeyWrap: 'Required' });
  }
  return {
    masterKeyWrap: Buffer.from(input.masterKeyWrap, 'base64'),
    recoveryKeyWrap: Buffer.from(input.recoveryKeyWrap, 'base64'),
  };
}

const keyNotAccepted = () => new ApiError('forbidden_field', 'This request may not carry an encryption key.', 400);

/** An older wrap is accepted only for an older account (or, while the new format is off, a keyless one). */
function assertWrapAllowed(cryptoVersion: string, masterKeyWrap: string | undefined): void {
  if (masterKeyWrap && (cryptoVersion === 'v2' || (v2Enabled() && cryptoVersion !== 'legacy'))) throw keyNotAccepted();
}

/**
 * The one place a password and an older wrap are written. The setting lets the database's guard
 * (migration 0016) accept the re-wrap; it lasts for this transaction only.
 */
async function writePassword(db: Database, userId: string, passwordHash: string, masterKeyWrap: string | undefined): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('tc.key_rewrap', ${userId}, true)`);
    await tx
      .update(users)
      .set({ passwordHash, ...(masterKeyWrap ? { masterKeyWrap: Buffer.from(masterKeyWrap, 'base64') } : {}), updatedAt: new Date() })
      .where(eq(users.id, userId));
  });
}

export async function signup(
  db: Database,
  input: { email: string; password: string; displayName: string; masterKeyWrap?: string; recoveryKeyWrap?: string; guestToken?: string },
  meta: DeviceMeta,
  currentClient = false,
): Promise<AuthResponse> {
  assertCreationOpen();
  // Once the new format is in force an older app can no longer create an account.
  assertCurrentClientWhenV2(currentClient);
  const wraps = olderSignupWraps(input, currentClient);
  const [existing] = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  if (existing) {
    throw ApiError.emailAlreadyRegistered();
  }

  const passwordHash = await hashPassword(input.password);
  const [user] = await db
    .insert(users)
    .values({
      email: input.email,
      passwordHash,
      displayName: input.displayName,
      status: 'unverified',
      // With wraps the database marks the account 'legacy'; without, it stays 'none' until keys are registered.
      ...wraps,
    })
    .returning() as [UserRow];

  await issueEmailVerifyCode(db, user.id, user.email);
  await claimGuestSession(db, user.id, input.guestToken);
  const { tokens } = await createSession(db, user.id, meta);

  return { user: toUserResponse(user), tokens };
}

export async function login(
  db: Database,
  input: { email: string; password: string },
  meta: DeviceMeta,
  currentClient = false,
): Promise<AuthResponse> {
  const [user] = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  if (!user || !user.passwordHash) {
    throw ApiError.invalidCredentials();
  }

  const valid = await verifyPassword(user.passwordHash, input.password);
  if (!valid) {
    throw ApiError.invalidCredentials();
  }

  if (user.status === 'suspended' || user.status === 'deleted') {
    throw ApiError.forbidden('Account is not active');
  }
  // Before anything is changed: an older app cannot use a new-format or keyless account.
  assertClientMayUseAccount(currentClient, user.cryptoVersion);

  if (await isNewDevice(db, user.id, meta)) {
    await sendNewDeviceAlert(db, user.email, meta.ip);
  }

  // F8: "30-day pending window (login cancels)" — a successful login is the
  // cancellation trigger. Dynamic import to avoid a static circular
  // dependency (modules/settings imports back from modules/auth for
  // verifyPassword) — same reasoning as T-17's purgeCapsuleNow.
  let effectiveUser = user;
  let deletionCancelled = false;
  if (user.status === 'pending_deletion') {
    deletionCancelled = true;
    const { cancelAccountDeletion } = await import('../settings/index.js');
    await cancelAccountDeletion(db, user.id);
    const [refreshed] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    effectiveUser = refreshed!;
  }

  const { tokens } = await createSession(db, user.id, meta);
  await db.update(users).set({ lastActiveAt: new Date() }).where(eq(users.id, user.id));

  return { user: toUserResponse(effectiveUser), tokens, ...(deletionCancelled ? { deletionCancelled } : {}) };
}

/**
 * `verify` is injectable so tests can verify against a locally-generated
 * keypair instead of Google's real JWKS endpoint (see google.ts).
 */
export async function googleOAuth(
  db: Database,
  idToken: string,
  meta: DeviceMeta,
  verify: (token: string) => Promise<GoogleIdTokenPayload> = verifyGoogleIdToken,
  guestToken?: string,
  attempt = 0,
  currentClient = false,
): Promise<{ created: boolean } & AuthResponse> {
  const payload = await verify(idToken);
  if (!payload.emailVerified) {
    // We trust Google's verification signal for auto-linking/ghost-claim —
    // if Google itself won't vouch for the email, don't either.
    throw ApiError.unauthorized('Google account email is not verified');
  }

  const [existingLink] = await db
    .select()
    .from(oauthAccounts)
    .where(and(eq(oauthAccounts.provider, 'google'), eq(oauthAccounts.providerUserId, payload.sub)))
    .limit(1);

  let user: UserRow;
  let created = false;

  if (existingLink) {
    const [linkedUser] = await db.select().from(users).where(eq(users.id, existingLink.userId)).limit(1);
    if (!linkedUser) {
      throw ApiError.notFound('User not found');
    }
    user = linkedUser;
  } else {
    const [existingUser] = await db.select().from(users).where(eq(users.email, payload.email)).limit(1);

    // Linking by email is safe only when the account already proved it owns
    // the address. Otherwise anyone could register a victim's address first
    // and keep their password once the victim arrives through Google.
    if (existingUser?.emailVerifiedAt) {
      assertClientMayUseAccount(currentClient, existingUser.cryptoVersion);
      await db.insert(oauthAccounts).values({
        userId: existingUser.id,
        provider: 'google',
        providerUserId: payload.sub,
      });
      user = existingUser;
    } else {
      if (existingUser && (existingUser.status === 'suspended' || existingUser.status === 'deleted')) {
        // Never a way around a suspension: refused, and left exactly as it is.
        throw ApiError.forbidden('Account is not active');
      }
      // Everything from here creates an account.
      assertCreationOpen();
      assertCurrentClientWhenV2(currentClient);
      let replacement: UserRow;
      try {
        replacement = await db.transaction(async (tx) => {
          const scoped = tx as unknown as Database;
          if (existingUser) {
            await quarantineUnverifiedAccount(scoped, await lockStillUnverified(scoped, existingUser), meta.ip);
          }
          const [newUser] = (await scoped
            .insert(users)
            .values({
              email: payload.email,
              displayName: payload.name,
              status: 'active',
              emailVerifiedAt: new Date(),
            })
            .returning()) as [UserRow];
          await scoped.insert(oauthAccounts).values({
            userId: newUser.id,
            provider: 'google',
            providerUserId: payload.sub,
          });
          return newUser;
        });
      } catch (err) {
        if (err instanceof AccountChangedError && attempt === 0) {
          return googleOAuth(db, idToken, meta, verify, guestToken, attempt + 1, currentClient);
        }
        throw err;
      }
      user = replacement;
      created = true;
    }

    await claimGhostRecipients(db, user.id, user.email);
  }

  if (user.status === 'suspended' || user.status === 'deleted') {
    throw ApiError.forbidden('Account is not active');
  }
  if (!created) assertClientMayUseAccount(currentClient, user.cryptoVersion);

  // Signing in again is what cancels a pending account deletion, with a password or with Google alike.
  let deletionCancelled = false;
  if (user.status === 'pending_deletion') {
    deletionCancelled = true;
    const { cancelAccountDeletion } = await import('../settings/index.js');
    await cancelAccountDeletion(db, user.id);
    const [refreshed] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    user = refreshed!;
  }

  await claimGuestSession(db, user.id, guestToken);

  if (await isNewDevice(db, user.id, meta)) {
    await sendNewDeviceAlert(db, user.email, meta.ip);
  }

  const { tokens } = await createSession(db, user.id, meta);
  await db.update(users).set({ lastActiveAt: new Date() }).where(eq(users.id, user.id));

  return { created, user: toUserResponse(user), tokens, ...(deletionCancelled ? { deletionCancelled } : {}) };
}

export async function refresh(db: Database, refreshToken: string): Promise<{ tokens: IssuedTokens }> {
  const { tokens } = await rotateRefreshToken(db, refreshToken);
  return { tokens };
}

export async function logout(db: Database, userId: string, sessionId: string): Promise<void> {
  await revokeSession(db, userId, sessionId);
}

export async function verifyEmail(db: Database, userId: string, code: string): Promise<User> {
  await consumeEmailVerifyCode(db, userId, code);
  const [user] = await db
    .update(users)
    .set({ emailVerifiedAt: new Date(), status: 'active' })
    .where(eq(users.id, userId))
    .returning() as [UserRow];
  await claimGhostRecipients(db, user.id, user.email);
  return toUserResponse(user);
}

export async function resendVerifyEmail(db: Database, userId: string): Promise<void> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.emailVerifiedAt) {
    return;
  }
  await issueEmailVerifyCode(db, user.id, user.email);
}

/** Always resolves without indicating whether the email exists (no account enumeration). */
export async function forgotPassword(db: Database, email: string): Promise<void> {
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (user) {
    await issuePasswordResetToken(db, user.id, user.email);
  }
}

/**
 * `masterKeyWrap` is optional (plan/STAGE-E-MOBILE-V1-E0.5-RECOVERY-FLOW-
 * SPIKE.md §5/§18): present when the client restored the master key via the
 * recovery-code flow (getRecoveryKeyForResetToken below) and re-wrapped it
 * under the new password before submitting — absent for a plain "forgot my
 * password, don't have my recovery code" reset, which still succeeds at the
 * account-access level but leaves the *old* masterKeyWrap in place,
 * unreadable under the new password (the explicit, accepted "lose password
 * + recovery code = historical content unrecoverable" product decision —
 * not something this function should try to soften).
 *
 * When present, it's written in the same single UPDATE statement as
 * passwordHash — one row, one statement, so Postgres already guarantees the
 * two can never land inconsistently with each other, exactly like
 * changePassword's existing pattern below. No transaction needed beyond
 * that for this specific invariant.
 */
export async function resetPassword(
  db: Database,
  token: string,
  newPassword: string,
  masterKeyWrap?: string,
  currentClient = false,
): Promise<void> {
  // Checked before the token is spent, so a refused request can be corrected and sent again.
  const account = await accountForResetToken(db, token, currentClient);
  assertWrapAllowed(account.cryptoVersion, masterKeyWrap);
  const userId = await consumePasswordResetToken(db, token);
  const passwordHash = await hashPassword(newPassword);
  await writePassword(db, userId, passwordHash, masterKeyWrap);
  await revokeAllSessions(db, userId);
}

async function accountForResetToken(db: Database, token: string, currentClient: boolean): Promise<UserRow> {
  const userId = await verifyPasswordResetToken(db, token);
  const [account] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!account) throw ApiError.invalidOrExpiredCode();
  assertClientMayUseAccount(currentClient, account.cryptoVersion);
  return account;
}

/**
 * Step 1 of the recovery-code path (E0.5 §5/§18): given a still-valid,
 * unconsumed reset token, return only the account's recoveryKeyWrap — never
 * the wider user row — so the client can attempt local recovery-code
 * restoration before choosing a new password. Does not consume the token;
 * `resetPassword` above still needs it. Selects only the one column that's
 * needed, not `select *`, so this can never accidentally widen into a
 * second way to read account data.
 */
export async function getRecoveryKeyForResetToken(db: Database, token: string, currentClient = false): Promise<string | null> {
  const account = await accountForResetToken(db, token, currentClient);
  return account.cryptoVersion !== 'v2' && account.recoveryKeyWrap ? account.recoveryKeyWrap.toString('base64') : null;
}

export async function getMe(db: Database, userId: string): Promise<User> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) {
    throw ApiError.notFound('User not found');
  }
  return toUserResponse(user);
}

export async function patchMe(db: Database, userId: string, patch: PatchMeRequest): Promise<User> {
  const [user] = await db
    .update(users)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning();
  if (!user) {
    throw ApiError.notFound('User not found');
  }
  return toUserResponse(user);
}

/**
 * Settings → Account password change (T-18) — distinct from forgot/reset:
 * the caller already knows the current password, so `masterKeyWrap` is a
 * client-computed re-wrap (unwrap under the old password, re-wrap under
 * the new one) rather than something only a recovery code could restore.
 * The current session stays alive; every other device is signed out.
 */
export async function changePassword(
  db: Database,
  userId: string,
  sessionId: string,
  input: { currentPassword: string; newPassword: string; masterKeyWrap?: string },
): Promise<void> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || !user.passwordHash || !(await verifyPassword(user.passwordHash, input.currentPassword))) {
    throw ApiError.invalidCredentials();
  }

  assertWrapAllowed(user.cryptoVersion, input.masterKeyWrap);
  // Without the re-wrap the existing key would no longer open under the new password.
  if (user.cryptoVersion === 'legacy' && user.masterKeyWrap && !input.masterKeyWrap) {
    throw new ApiError('validation_failed', 'The key re-wrapped under the new password is required', 422, { masterKeyWrap: 'Required' });
  }

  const passwordHash = await hashPassword(input.newPassword);
  await writePassword(db, userId, passwordHash, input.masterKeyWrap);

  await revokeOtherSessions(db, userId, sessionId);
}

/**
 * Creates the first encryption key for an account that has none, usually an
 * OAuth-only account — it has no passwordHash/masterKeyWrap yet (Google signup never generates one,
 * since there's no password to derive it from), so unlike changePassword
 * there's no existing password to verify and no old key to re-wrap from.
 * Rejects if the account already has a key — that account must use
 * changePassword or forgot/reset instead.
 */
export async function setInitialPassword(
  db: Database,
  userId: string,
  input: { newPassword: string; masterKeyWrap?: string; recoveryKeyWrap?: string },
): Promise<User> {
  assertCreationOpen();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) {
    throw ApiError.notFound('User not found');
  }
  // An existing key is never replaced: that would strand everything wrapped under it.
  if (user.masterKeyWrap || user.recoveryKeyWrap) {
    throw ApiError.passwordAlreadySet();
  }
  // New format: the password protects no key, so this only adds a password to sign in with.
  if (v2Enabled() || user.cryptoVersion === 'v2') {
    if (input.masterKeyWrap || input.recoveryKeyWrap) throw keyNotAccepted();
    if (user.passwordHash) throw ApiError.passwordAlreadySet();
    const [updated] = await db
      .update(users)
      .set({ passwordHash: await hashPassword(input.newPassword), updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return toUserResponse(updated!);
  }
  if (!input.masterKeyWrap || !input.recoveryKeyWrap) {
    throw ApiError.validationFailed({ masterKeyWrap: 'Required', recoveryKeyWrap: 'Required' });
  }
  // No key but already a password (a reset on an account that never had a
  // key): allow creating the key only to someone who knows that password.
  if (user.passwordHash && !(await verifyPassword(user.passwordHash, input.newPassword))) {
    throw ApiError.invalidCredentials();
  }

  const passwordHash = await hashPassword(input.newPassword);
  const [updated] = await db
    .update(users)
    .set({
      passwordHash,
      masterKeyWrap: Buffer.from(input.masterKeyWrap, 'base64'),
      recoveryKeyWrap: Buffer.from(input.recoveryKeyWrap, 'base64'),
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning();
  return toUserResponse(updated!);
}

export async function requestEmailChange(db: Database, userId: string, newEmail: string, currentPassword: string): Promise<void> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || !user.passwordHash || !(await verifyPassword(user.passwordHash, currentPassword))) {
    throw ApiError.invalidCredentials();
  }

  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, newEmail)).limit(1);
  if (existing) {
    throw ApiError.emailAlreadyRegistered();
  }

  await db.update(users).set({ pendingEmail: newEmail, updatedAt: new Date() }).where(eq(users.id, userId));
  await issueChangeEmailCode(db, userId, newEmail);
}

export async function confirmEmailChange(db: Database, userId: string, sessionId: string, code: string): Promise<User> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || !user.pendingEmail) {
    throw ApiError.invalidOrExpiredCode();
  }
  const newEmail = user.pendingEmail;

  // Outside the transaction below: a wrong guess must stay counted even though the request fails.
  await checkChangeEmailCode(db, userId, newEmail, code);

  let updated: UserRow;
  try {
    updated = await db.transaction(async (tx) => {
      const scoped = tx as unknown as Database;
      const [row] = await scoped
        .update(users)
        .set({ email: newEmail, pendingEmail: null, emailVerifiedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(users.id, userId), eq(users.pendingEmail, newEmail)))
        .returning();
      if (!row) throw ApiError.invalidOrExpiredCode();
      // Retires this code, plus codes and reset links already sent to the old address, and signs out other
      // devices. It does not unlink Google sign-in: a linked Google account still opens this account.
      await invalidateOutstandingCodes(scoped, userId);
      await revokeOtherSessions(scoped, userId, sessionId);
      return row;
    });
  } catch (err) {
    // Someone registered the address after it was requested. The unique index is the check that cannot race.
    if (!isUniqueViolation(err)) throw err;
    await db.update(users).set({ pendingEmail: null, updatedAt: new Date() }).where(eq(users.id, userId));
    throw ApiError.emailAlreadyRegistered();
  }

  // The change has happened: failing to say so must not report it as failed.
  await sendEmailChanged(db, user.email).catch((err: unknown) => {
    logger.error({ err, userId }, 'Could not send the email-changed notice');
  });
  return toUserResponse(updated);
}

/** Drizzle wraps the driver's error, so the Postgres code may sit one level down. */
function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
}
