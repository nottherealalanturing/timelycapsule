// Copied from apps/web/src/lib/v2/account-kind.ts. Keep them in step.
import type { User } from '@tc/contracts';

export type AccountKind = 'v2' | 'legacy' | 'none' | 'refused';

/**
 * Which keys an account has, taking this device's memory into account: once a browser has used an account's
 * new-format keys, a server saying otherwise is refused, so it cannot talk the app into older encryption.
 */
export function accountKind(user: Pick<User, 'cryptoVersion' | 'masterKeyWrap'>, seenNewFormatHere: boolean): AccountKind {
  const claimed = user.cryptoVersion ?? (user.masterKeyWrap ? 'legacy' : 'none');
  if (seenNewFormatHere && claimed !== 'v2') return 'refused';
  return claimed;
}
