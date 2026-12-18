/**
 * The one capsule made on this phone without an account. A guest has no account key, so the capsule's own key is
 * kept here (SecureStore), with the guest session and the link token.
 *
 * This entry is device-only on both platforms (iOS: `WHEN_UNLOCKED_THIS_DEVICE_ONLY` via `secure-storage.ts`; Android:
 * excluded from backups). The server never holds the capsule key, so if this entry is lost (lost phone, new phone, an
 * uninstall that clears it, or a restore that does not carry it) a guest capsule that was never shared and never claimed
 * CANNOT be recovered on a replacement device. A link already sent to a recipient keeps working, because the key is in
 * that link. Signing up and claiming the capsule on the same phone is what makes it recoverable.
 */
import type { DraftPin } from '@tc/crypto/v2';
import { deleteSecret, getSecret, setSecret } from '../secure-storage';
import { clearGuestDraft } from './guest-draft-store';

export interface GuestCapsule {
  capsuleId: string;
  recipientId: string;
  recipientToken: string;
  keyRecord: string;
  pin: DraftPin | null;
  sealed: boolean;
  /** Set once the unsealed letter is safely in an account's local draft, so it is never moved twice. */
  letterMoved?: boolean;
}

export interface GuestSession {
  token: string;
  capsule: GuestCapsule | null;
}

const KEY = 'tc2_guest';

export async function loadGuest(): Promise<GuestSession | null> {
  try {
    const raw = await getSecret(KEY);
    return raw ? (JSON.parse(raw) as GuestSession) : null;
  } catch {
    return null;
  }
}

export const saveGuest = (session: GuestSession): Promise<void> => setSecret(KEY, JSON.stringify(session));

/** Drops the guest session and capsule key, and leaves any unsealed letter on the phone. */
export const forgetGuestSession = (): Promise<void> => deleteSecret(KEY);

export async function clearGuest(): Promise<void> {
  await forgetGuestSession();
  await clearGuestDraft().catch(() => {});
}
