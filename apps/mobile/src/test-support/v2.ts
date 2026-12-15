/** Real account keys and real capsules for tests, made with the same library the app uses. */
import {
  createKeyset,
  encryptLetter,
  newCapsuleKey,
  openCapsuleKey,
  openOwnerLetter,
  toUnlockedKeys,
  verifyKeyset,
  type UnlockedKeys,
} from '@tc/crypto/v2';
import { textToEnvelope, type LetterEnvelope } from '../lib/letter-envelope';

export async function makeOwnerKeys(userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'): Promise<UnlockedKeys> {
  const made = await createKeyset({ userId, nonce: crypto.getRandomValues(new Uint8Array(32)) });
  const u = made.upload;
  const bundle = { chain: [{ state: u.state, tag: u.tag }], envelope: u.envelope, wrappedAuthKey: u.wrappedAuthKey };
  return toUnlockedKeys(userId, made.masterKey, bundle, await verifyKeyset(made.masterKey, bundle, null));
}

export const wrappedKey = (keys: UnlockedKeys, capsuleId: string) => newCapsuleKey(keys, capsuleId);

export async function writtenLetter(capsuleKey: Uint8Array, capsuleId: string, text: string | LetterEnvelope): Promise<string> {
  const envelope = typeof text === 'string' ? textToEnvelope(text) : text;
  return (await encryptLetter(capsuleKey, capsuleId, envelope, null)).contentDocEnc;
}

/** What the owner would read back from what was sent to the server. */
export async function readLetter(keys: UnlockedKeys, capsuleId: string, ownerKeyWrap: string, contentDocEnc: string) {
  const opened = await openOwnerLetter(keys, capsuleId, { state: 'draft', ownerKeyWrap, contentDocEnc }, [], null);
  return { envelope: opened.letter as LetterEnvelope & { attachments?: unknown }, capsuleKey: await openCapsuleKey(keys, capsuleId, ownerKeyWrap) };
}
