/**
 * Password reset for a zero-access account.
 *
 * The owner's master key is stored only wrapped: once under the password and
 * once under the recovery code. A new password therefore needs a new
 * password-wrap of the *same* master key, and the only way to obtain that key
 * without the old password is to unwrap the recovery copy here, in the
 * browser. A reset sent without it succeeds at sign-in and leaves everything
 * encrypted unopenable, so that path must be chosen explicitly.
 */
import {
  parseRecoveryCode,
  restoreMasterKeyFromRecoveryCode,
  unwrapMasterKeyWithPassword,
  wrapMasterKeyWithPassword,
} from '@tc/crypto';
import { PasswordSchema, type ResetPasswordRequest } from '@tc/contracts';

export interface PasswordResetApi {
  getResetRecoveryKey: (token: string) => Promise<{ recoveryKeyWrap: string | null }>;
  resetPassword: (input: ResetPasswordRequest) => Promise<unknown>;
}

export type ResetProblem = 'weak_password' | 'wrong_recovery_code' | 'no_recovery_kit' | 'not_acknowledged';

export class PasswordResetError extends Error {
  constructor(public readonly problem: ResetProblem) {
    super(problem);
    this.name = 'PasswordResetError';
  }
}

export function passwordProblem(password: string): string | null {
  const parsed = PasswordSchema.safeParse(password);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Choose a different password.');
}

/** What someone types back in: spaces, lower case and stray dashes are forgiven. */
export function normalizeRecoveryCode(input: string): string {
  return input.replace(/\s+/g, '').toUpperCase();
}

/** Resets the password and keeps every capsule openable. Nothing is sent to the server unless the new wrap is proven correct. */
export async function resetWithRecoveryCode(
  api: PasswordResetApi,
  input: { token: string; recoveryCode: string; newPassword: string },
): Promise<void> {
  if (passwordProblem(input.newPassword)) throw new PasswordResetError('weak_password');

  // Does not consume the token, so a mistyped code can simply be retried.
  const { recoveryKeyWrap } = await api.getResetRecoveryKey(input.token);
  if (!recoveryKeyWrap) throw new PasswordResetError('no_recovery_kit');

  let masterKey: Uint8Array;
  try {
    const code = parseRecoveryCode(normalizeRecoveryCode(input.recoveryCode));
    masterKey = await restoreMasterKeyFromRecoveryCode(recoveryKeyWrap, code);
  } catch {
    throw new PasswordResetError('wrong_recovery_code');
  }

  const masterKeyWrap = await wrapMasterKeyWithPassword(masterKey, input.newPassword);
  // Open what we are about to store, with the password the user chose, before storing it.
  const check = await unwrapMasterKeyWithPassword(masterKeyWrap, input.newPassword);
  if (check.length !== masterKey.length || check.some((byte, i) => byte !== masterKey[i])) {
    throw new Error('New key wrap failed verification');
  }

  await api.resetPassword({ token: input.token, newPassword: input.newPassword, masterKeyWrap });
}

/** Account access only. The caller must have shown the consequences and had them accepted. */
export async function resetWithoutRecoveryCode(
  api: PasswordResetApi,
  input: { token: string; newPassword: string; acknowledgedLoss: boolean },
): Promise<void> {
  if (input.acknowledgedLoss !== true) throw new PasswordResetError('not_acknowledged');
  if (passwordProblem(input.newPassword)) throw new PasswordResetError('weak_password');
  // No masterKeyWrap: the stored wraps are left exactly as they are, so the
  // recovery code, if found later, still works through another reset.
  await api.resetPassword({ token: input.token, newPassword: input.newPassword });
}
