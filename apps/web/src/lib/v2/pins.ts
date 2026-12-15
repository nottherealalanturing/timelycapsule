/**
 * The newest version of each capsule's letter this browser has seen, so an older one served later is noticed. Not
 * secret. A record is only removed when the person chooses to accept what the server holds.
 */
import type { DraftPin } from '@tc/crypto/v2';

const key = (capsuleId: string) => `tc:pin:${capsuleId}`;

export function loadPin(capsuleId: string): DraftPin | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const value = JSON.parse(localStorage.getItem(key(capsuleId)) ?? 'null') as DraftPin | null;
    return value && value.capsuleId === capsuleId && Number.isSafeInteger(value.revision) && typeof value.hash === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** Only for a version the server has accepted or that was just opened. Never moves backwards. */
export function savePin(pin: DraftPin): void {
  const current = loadPin(pin.capsuleId);
  if (current && current.revision > pin.revision) return;
  localStorage.setItem(key(pin.capsuleId), JSON.stringify(pin));
}

export const forgetPin = (capsuleId: string): void => localStorage.removeItem(key(capsuleId));
