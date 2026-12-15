import { z } from 'zod';

/**
 * Auth module schemas (T-04, plan/03-ARCHITECTURE.md §14 AUTH block).
 * 2FA (`/auth/totp/*`) and OAuth (`/auth/oauth/*`) are deferred to T-33/T-05
 * respectively — not modeled here yet.
 */

export const PasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(256);

export const UserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  /** Staged new address awaiting the `change_email` OTP confirmation (T-18) — null unless an email change is in progress. */
  pendingEmail: z.string().email().nullable(),
  displayName: z.string(),
  handle: z.string().nullable(),
  avatarKey: z.string().nullable(),
  /**
   * `YYYY-MM-DD`, or null. The column has existed since T-02 and
   * `PatchMeRequest` has always accepted it; nothing read it back until
   * Capsule Creation V2's Horizon, which uses it to offer a writer moments in
   * their own life ("When you turn 40") rather than only lengths of time.
   */
  birthday: z.string().nullable(),
  timezone: z.string(),
  locale: z.string(),
  status: z.enum(['unverified', 'active', 'suspended', 'pending_deletion', 'deleted', 'ghost']),
  emailVerifiedAt: z.string().nullable(),
  /**
   * The owner master key, still wrapped under Argon2id(password) — base64,
   * `@tc/crypto`'s master-key.ts unwraps it client-side with the password
   * already in hand (login form, or the unlock re-prompt). Null for
   * accounts predating this column and for OAuth-only accounts with no
   * password to derive a wrap key from (T-11 decisions log).
   */
  masterKeyWrap: z.string().nullable(),
  /** Which key scheme the account uses. Informational: a client never creates keys because of it. */
  cryptoVersion: z.enum(['none', 'legacy', 'v2']).optional(),
  /** False for an account that only signs in with Google. Accounts on the new format have no key under a password. */
  hasPassword: z.boolean().optional(),
  createdAt: z.string(),
});
export type User = z.infer<typeof UserSchema>;

export const TokensSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number().int().positive(),
});
export type Tokens = z.infer<typeof TokensSchema>;

export const AuthResponseSchema = z.object({
  user: UserSchema,
  tokens: TokensSchema,
  /** True when this sign-in ended a pending account deletion, so the app can say so. */
  deletionCancelled: z.boolean().optional(),
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const SignupRequestSchema = z.object({
  email: z.string().email(),
  password: PasswordSchema,
  displayName: z.string().min(1).max(120),
  /**
   * Client-generated owner master key, already wrapped twice before it
   * ever reaches the server (base64): once under Argon2id(password) and
   * once under a printable recovery code the signup UI must have shown
   * the user already (06 §A "mandatory nag"). The server only ever stores
   * ciphertext here — see users.masterKeyWrap/recoveryKeyWrap.
   */
  /** Older scheme only: required while format v2 is off, refused once it is on. */
  masterKeyWrap: z.string().min(1).optional(),
  recoveryKeyWrap: z.string().min(1).optional(),
  /** Present when converting a guest session (01 §4.1b / T-15b) — claims that session's capsule(s) into the new account. */
  guestToken: z.string().min(1).optional(),
});
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const GoogleOAuthRequestSchema = z.object({
  idToken: z.string().min(1),
  /** Present when converting a guest session (01 §4.1b / T-15b) — claims that session's capsule(s) into the new account. */
  guestToken: z.string().min(1).optional(),
});
export type GoogleOAuthRequest = z.infer<typeof GoogleOAuthRequestSchema>;

export const RefreshRequestSchema = z.object({
  refreshToken: z.string().min(1),
});
export type RefreshRequest = z.infer<typeof RefreshRequestSchema>;

export const RefreshResponseSchema = z.object({
  tokens: TokensSchema,
});
export type RefreshResponse = z.infer<typeof RefreshResponseSchema>;

export const LogoutRequestSchema = z.object({
  refreshToken: z.string().min(1).optional(),
});
export type LogoutRequest = z.infer<typeof LogoutRequestSchema>;

export const VerifyEmailRequestSchema = z.object({
  code: z.string().min(1),
});
export type VerifyEmailRequest = z.infer<typeof VerifyEmailRequestSchema>;

export const ForgotPasswordRequestSchema = z.object({
  email: z.string().email(),
});
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequestSchema>;

export const ResetPasswordRequestSchema = z.object({
  token: z.string().min(1),
  newPassword: PasswordSchema,
  /**
   * Optional client-computed replacement master-key wrap (base64), exactly
   * like ChangePasswordRequest's masterKeyWrap — present when the client
   * restored the master key via the recovery-code flow (see
   * RecoveryKeyRequestSchema below) before choosing a new password. Omitted
   * by a plain "I forgot my password" reset that has no recovery code to
   * restore from — that reset still succeeds (the account remains
   * reachable), but the *old* masterKeyWrap is left in place, unreadable
   * under the new password: by design (plan/STAGE-E-MOBILE-V1-E0.5-RECOVERY-
   * FLOW-SPIKE.md §4/§8), not a bug to silently paper over.
   */
  masterKeyWrap: z.string().min(1).optional(),
});
export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequestSchema>;

/**
 * Step 1 of the recovery-code path (E0.5 §5/§18): given a still-valid,
 * unconsumed password-reset token, fetch the account's recoveryKeyWrap so
 * the client can attempt local recovery-code restoration *before* choosing
 * a new password. Does not consume the token — the same token is still
 * needed for the actual ResetPasswordRequest afterward. Deliberately
 * separate from ResetPasswordRequestSchema's token field even though both
 * carry the same value, so each request's intent is self-documenting.
 */
export const RecoveryKeyRequestSchema = z.object({
  token: z.string().min(1),
});
export type RecoveryKeyRequest = z.infer<typeof RecoveryKeyRequestSchema>;

/**
 * Deliberately the only field on this response — never the wider User
 * shape — so this endpoint cannot become a second way to read account data
 * (E0.5 §12's "must never expose... arbitrary user endpoints" rule).
 * `null` for accounts with no recovery kit (pre-dates the column, or an
 * OAuth-only account that never set a password).
 */
export const RecoveryKeyResponseSchema = z.object({
  recoveryKeyWrap: z.string().nullable(),
});
export type RecoveryKeyResponse = z.infer<typeof RecoveryKeyResponseSchema>;

/**
 * Password change while logged in (Settings → Account, T-18) — distinct
 * from forgot/reset (T-04): the caller already knows their current
 * password, so the master key can be re-wrapped client-side (unwrap under
 * the old password, re-wrap under the new one) and sent up alongside the
 * new password hash, exactly like signup's masterKeyWrap. Forgot/reset has
 * no such thing to send since the user *doesn't* have the old password.
 */
export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: PasswordSchema,
  /** Older accounts only: the existing key re-wrapped under the new password. */
  masterKeyWrap: z.string().min(1).optional(),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

/**
 * Sets a first encryption password for an OAuth-only account (no prior
 * passwordHash/masterKeyWrap) — distinct from ChangePassword, which
 * requires knowing an existing password to re-wrap the master key under.
 * A Google-only signup never generates a master key at all (no password to
 * derive it from), so this is the only path such an account has to
 * establish one; both the new masterKeyWrap and a fresh recoveryKeyWrap
 * are generated client-side, exactly like password signup.
 */
export const SetInitialPasswordRequestSchema = z.object({
  newPassword: PasswordSchema,
  /** Older scheme only, as at signup. */
  masterKeyWrap: z.string().min(1).optional(),
  recoveryKeyWrap: z.string().min(1).optional(),
});
export type SetInitialPasswordRequest = z.infer<typeof SetInitialPasswordRequestSchema>;

export const ChangeEmailRequestSchema = z.object({
  newEmail: z.string().email(),
  currentPassword: z.string().min(1),
});
export type ChangeEmailRequest = z.infer<typeof ChangeEmailRequestSchema>;

export const ConfirmEmailChangeRequestSchema = z.object({
  code: z.string().min(1),
});
export type ConfirmEmailChangeRequest = z.infer<typeof ConfirmEmailChangeRequestSchema>;

export const SessionSchema = z.object({
  id: z.string().uuid(),
  deviceName: z.string().nullable(),
  platform: z.enum(['web', 'ios', 'android']),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
  current: z.boolean(),
});
export type Session = z.infer<typeof SessionSchema>;

export const SessionsResponseSchema = z.object({
  data: z.array(SessionSchema),
});
export type SessionsResponse = z.infer<typeof SessionsResponseSchema>;

export const MeResponseSchema = z.object({
  user: UserSchema,
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const PatchMeRequestSchema = z
  .object({
    displayName: z.string().min(1).max(120),
    handle: z.string().min(3).max(30).nullable(),
    avatarKey: z.string().nullable(),
    birthday: z.string().nullable(),
    timezone: z.string(),
    locale: z.string(),
    quietHours: z.object({ start: z.string(), end: z.string() }).nullable(),
    marketingOptIn: z.boolean(),
  })
  .partial();
export type PatchMeRequest = z.infer<typeof PatchMeRequestSchema>;
