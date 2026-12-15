/**
 * Moving this device's guest capsule into the account that just unlocked its new-format keys. The device copy of
 * the capsule key is dropped only after the capsule has been read back from the server and opened by the account.
 */
import { openCapsuleKey, ownerWrapFor, restoreGuestCapsuleKey, type UnlockedKeys } from '@tc/crypto/v2';
import { capsulesApi, guestApi } from '../api-client';
import { clearGuestSession, getGuestCapsule, getGuestToken } from '../guest-store';

export type ClaimOutcome = 'nothing' | 'claimed' | 'failed';

export async function claimGuestCapsule(keys: UnlockedKeys): Promise<ClaimOutcome> {
  const guestToken = getGuestToken();
  const cached = getGuestCapsule();
  // A capsule made by an older version of this app has no new-format record. It stays where it is, on its link.
  if (!guestToken || !cached?.keyRecord) return 'nothing';
  try {
    const capsuleKey = restoreGuestCapsuleKey(cached.keyRecord, cached.capsuleId);
    const ownerKeyWrap = await ownerWrapFor(keys, cached.capsuleId, capsuleKey);
    await guestApi.claim({ guestToken, wraps: [{ capsuleId: cached.capsuleId, ownerKeyWrap }] });
    const { capsule } = await capsulesApi.get(cached.capsuleId);
    await openCapsuleKey(keys, capsule.id, capsule.ownerKeyWrap!);
    clearGuestSession();
    return 'claimed';
  } catch {
    return 'failed';
  }
}
