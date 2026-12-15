/**
 * A copy gets its own key, so the server can only make an empty draft: this device opens the original and encrypts
 * its text again for the copy. Attachments are not copied, and neither is the passphrase condition.
 */
import { copyLetterToDraft, type UnlockedKeys } from '@tc/crypto/v2';
import { capsulesApi } from '../api-client';
import { loadPin, savePin } from './pins';

export async function duplicateCapsule(keys: UnlockedKeys, capsuleId: string): Promise<string> {
  const { capsule: source } = await capsulesApi.get(capsuleId);
  const { capsule: copy } = await capsulesApi.duplicate(capsuleId);
  const made = await copyLetterToDraft(keys, source, copy.id, loadPin(source.id));
  await capsulesApi.patch(copy.id, {
    ownerKeyWrap: made.ownerKeyWrap,
    ...(made.contentDocEnc ? { contentDocEnc: made.contentDocEnc, baseContentSha256: null } : {}),
  });
  if (made.pin) savePin(made.pin);
  return copy.id;
}
