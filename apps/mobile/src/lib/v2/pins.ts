/**
 * The newest version of each capsule's letter this phone has seen, so an older one served later is noticed. Not
 * secret. A record is only removed when the person chooses to accept what the server holds.
 */
import type { DraftPin } from '@tc/crypto/v2';
import * as SecureStore from 'expo-secure-store';

const key = (capsuleId: string) => `tc2_pin_${capsuleId}`;

export async function loadPin(capsuleId: string): Promise<DraftPin | null> {
  try {
    const value = JSON.parse((await SecureStore.getItemAsync(key(capsuleId))) ?? 'null') as DraftPin | null;
    return value && value.capsuleId === capsuleId && Number.isSafeInteger(value.revision) && typeof value.hash === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** Only for a version the server has accepted or that was just opened. Never moves backwards. */
export async function savePin(pin: DraftPin): Promise<void> {
  const current = await loadPin(pin.capsuleId);
  if (current && current.revision > pin.revision) return;
  await SecureStore.setItemAsync(key(pin.capsuleId), JSON.stringify(pin));
}

export const forgetPin = (capsuleId: string): Promise<void> => SecureStore.deleteItemAsync(key(capsuleId));
