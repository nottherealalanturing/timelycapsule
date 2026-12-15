/**
 * Moving this phone's guest capsule into the account that just unlocked its keys. The phone's copy of the capsule
 * key is dropped only after the capsule has been read back from the server and opened by the account.
 */
import { openCapsuleKey, ownerWrapFor, restoreGuestCapsuleKey, type UnlockedKeys } from '@tc/crypto/v2';
import { capsulesApi, guestApi } from '../api-client';
import { clearGuest, loadGuest } from './guest-store';

export type ClaimOutcome = 'nothing' | 'claimed' | 'failed';

export async function claimGuestCapsule(keys: UnlockedKeys): Promise<ClaimOutcome> {
  const guest = await loadGuest();
  if (!guest?.capsule) return 'nothing';
  const { capsuleId, keyRecord } = guest.capsule;
  try {
    const capsuleKey = restoreGuestCapsuleKey(keyRecord, capsuleId);
    const ownerKeyWrap = await ownerWrapFor(keys, capsuleId, capsuleKey);
    await guestApi.claim({ guestToken: guest.token, wraps: [{ capsuleId, ownerKeyWrap }] });
    const { capsule } = await capsulesApi.get(capsuleId);
    await openCapsuleKey(keys, capsule.id, capsule.ownerKeyWrap!);
    await clearGuest();
    return 'claimed';
  } catch {
    return 'failed';
  }
}
