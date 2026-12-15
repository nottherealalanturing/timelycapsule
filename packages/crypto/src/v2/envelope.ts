/**
 * Format v2: header || IV(12) || AES-256-GCM ciphertext and tag.
 * header = "TC" || 0x02 || type || profile || salt(16, profiles 1 and 2 only).
 * The header and the object's context are authenticated, so a blob cannot be
 * moved to another capsule, slot, thread, account or purpose.
 */
import { decryptBytes, encryptBytes } from '../aes';
import { deriveKeyFromPassword } from '../kdf';
import { concatBytes, u16, utf8 } from './bytes';
import { hkdf32 } from './hash';
import { random16, randomIv } from './random';

export const ObjectType = {
  content: 0x01,
  media: 0x02,
  reply: 0x03,
  ownerWrap: 0x04,
  recoveryEnvelope: 0x05,
  deviceInner: 0x06,
  deviceOuter: 0x07,
  authKeyWrap: 0x08,
  linkPassphrase: 0x09,
  localDraft: 0x0a,
} as const;
export type ObjectType = (typeof ObjectType)[keyof typeof ObjectType];

export const Profile = { rawKey: 0x00, passphrase1: 0x01, recoveryHkdf: 0x02 } as const;
export type Profile = (typeof Profile)[keyof typeof Profile];

/** Each type permits exactly one profile. */
const PROFILE_OF: Record<ObjectType, Profile> = {
  [ObjectType.content]: Profile.rawKey,
  [ObjectType.media]: Profile.rawKey,
  [ObjectType.reply]: Profile.rawKey,
  [ObjectType.ownerWrap]: Profile.rawKey,
  [ObjectType.recoveryEnvelope]: Profile.recoveryHkdf,
  [ObjectType.deviceInner]: Profile.passphrase1,
  [ObjectType.deviceOuter]: Profile.rawKey,
  [ObjectType.authKeyWrap]: Profile.rawKey,
  [ObjectType.linkPassphrase]: Profile.passphrase1,
  [ObjectType.localDraft]: Profile.rawKey,
};

const SALTED: readonly Profile[] = [Profile.passphrase1, Profile.recoveryHkdf];
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Bytes a key-encrypted (profile 0) object adds to its plaintext. */
export const RAW_KEY_OVERHEAD = 5 + IV_BYTES + TAG_BYTES;
export const RECOVERY_INFO = 'tc/v2/recovery';

/** Anything that fails to decrypt, on either platform. It carries no detail and no cause. */
export class DecryptError extends Error {
  constructor() {
    super('This could not be decrypted.');
    this.name = 'DecryptError';
  }
}

export async function decryptOrFail(key: Uint8Array, iv: Uint8Array, sealed: Uint8Array, aad?: Uint8Array): Promise<Uint8Array> {
  try {
    return await decryptBytes(key, iv, sealed, aad);
  } catch {
    throw new DecryptError();
  }
}

export function buildHeader(type: ObjectType, salt?: Uint8Array): Uint8Array {
  const profile = PROFILE_OF[type];
  if (SALTED.includes(profile) !== Boolean(salt) || (salt && salt.length !== 16)) throw new Error('Wrong salt for this object type');
  return concatBytes(new Uint8Array([0x54, 0x43, 0x02, type, profile]), salt ?? new Uint8Array(0));
}

export function buildAad(header: Uint8Array, fields: Uint8Array[]): Uint8Array {
  return concatBytes(utf8('tc.aad.v2'), new Uint8Array([0]), header, ...fields.flatMap((f) => [u16(f.length), f]));
}

export interface ParsedBlob {
  header: Uint8Array;
  salt: Uint8Array | null;
  iv: Uint8Array;
  sealed: Uint8Array;
}

export function parseBlob(blob: Uint8Array, expected: ObjectType): ParsedBlob {
  const profile = PROFILE_OF[expected];
  const headerLength = SALTED.includes(profile) ? 21 : 5;
  if (blob.length < headerLength + IV_BYTES + TAG_BYTES) throw new Error('Encrypted data is too short');
  if (blob[0] !== 0x54 || blob[1] !== 0x43 || blob[2] !== 0x02) throw new Error('Not a version 2 encrypted object');
  if (blob[3] !== expected) throw new Error('Encrypted data is of a different type');
  if (blob[4] !== profile) throw new Error('Encrypted data uses a different key profile');
  return {
    header: blob.slice(0, headerLength),
    salt: headerLength === 21 ? blob.slice(5, 21) : null,
    iv: blob.slice(headerLength, headerLength + IV_BYTES),
    sealed: blob.slice(headerLength + IV_BYTES),
  };
}

async function encryptWith(header: Uint8Array, key: Uint8Array, fields: Uint8Array[], plaintext: Uint8Array): Promise<Uint8Array> {
  const { iv, ciphertext } = await encryptBytes(key, plaintext, buildAad(header, fields), randomIv());
  return concatBytes(header, iv, ciphertext);
}

function assertRawKey(type: ObjectType, key: Uint8Array): void {
  if (PROFILE_OF[type] !== Profile.rawKey || key.length !== 32) throw new Error('Wrong key for this object type');
}

/** Objects keyed by a 256-bit key (profile 0). */
export async function sealWithKey(type: ObjectType, key: Uint8Array, fields: Uint8Array[], plaintext: Uint8Array): Promise<Uint8Array> {
  assertRawKey(type, key);
  return encryptWith(buildHeader(type), key, fields, plaintext);
}

export async function openWithKey(type: ObjectType, key: Uint8Array, fields: Uint8Array[], blob: Uint8Array): Promise<Uint8Array> {
  assertRawKey(type, key);
  const parsed = parseBlob(blob, type);
  return decryptOrFail(key, parsed.iv, parsed.sealed, buildAad(parsed.header, fields));
}

async function saltedKey(type: ObjectType, secret: Uint8Array, salt: Uint8Array): Promise<Uint8Array> {
  // The parameters follow from the object type's profile, never from stored values.
  const profile = PROFILE_OF[type];
  if (profile === Profile.passphrase1) return deriveKeyFromPassword(secret, salt);
  if (profile === Profile.recoveryHkdf) return hkdf32(secret, RECOVERY_INFO, salt);
  throw new Error('This object type is not protected by a passphrase or recovery key');
}

/** Objects keyed by a passphrase (profile 1) or the recovery key (profile 2). */
export async function sealWithSecret(type: ObjectType, secret: Uint8Array, fields: Uint8Array[], plaintext: Uint8Array): Promise<Uint8Array> {
  const salt = random16();
  const key = await saltedKey(type, secret, salt);
  return encryptWith(buildHeader(type, salt), key, fields, plaintext);
}

export async function openWithSecret(type: ObjectType, secret: Uint8Array, fields: Uint8Array[], blob: Uint8Array): Promise<Uint8Array> {
  const parsed = parseBlob(blob, type);
  const key = await saltedKey(type, secret, parsed.salt!);
  return decryptOrFail(key, parsed.iv, parsed.sealed, buildAad(parsed.header, fields));
}
