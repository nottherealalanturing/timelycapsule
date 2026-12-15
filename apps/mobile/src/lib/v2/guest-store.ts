/**
 * The one capsule made on this phone without an account. A guest has no account key, so the capsule's own key is
 * kept here (SecureStore), with the guest session and the link token.
 */
import type { DraftPin } from '@tc/crypto/v2';
import * as SecureStore from 'expo-secure-store';
import { clearGuestDraft } from './guest-draft-store';

export interface GuestCapsule {
  capsuleId: string;
  recipientId: string;
  recipientToken: string;
  keyRecord: string;
  pin: DraftPin | null;
  sealed: boolean;
}

export interface GuestSession {
  token: string;
  capsule: GuestCapsule | null;
}

const KEY = 'tc2_guest';

export async function loadGuest(): Promise<GuestSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    return raw ? (JSON.parse(raw) as GuestSession) : null;
  } catch {
    return null;
  }
}

export const saveGuest = (session: GuestSession): Promise<void> => SecureStore.setItemAsync(KEY, JSON.stringify(session));

export async function clearGuest(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
  await clearGuestDraft().catch(() => {});
}
