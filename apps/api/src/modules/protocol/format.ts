/**
 * The server's reading of the new format's outer bytes (packages/crypto/V2.md): enough to
 * refuse older or unencrypted input. It opens nothing and cannot check that anything decrypts.
 */
import { createHash } from 'node:crypto';
import { contentFormatRejected, staleWrite } from './errors.js';

/** `54 43 02 type profile`, then a 12-byte IV, the ciphertext and a 16-byte tag. */
const OBJECT_TYPE = { content: 1, media: 2, reply: 3, ownerWrap: 4 } as const;
export type NewFormatKind = keyof typeof OBJECT_TYPE;

export const NEW_FORMAT_HEADER_BYTES = 5;
const MIN_LENGTH = NEW_FORMAT_HEADER_BYTES + 12 + 16;
const OWNER_WRAP_LENGTH = MIN_LENGTH + 32;

export function hasNewFormatHeader(bytes: Buffer | null | undefined, kind: NewFormatKind): boolean {
  if (!bytes || bytes.length < NEW_FORMAT_HEADER_BYTES) return false;
  return bytes.subarray(0, NEW_FORMAT_HEADER_BYTES).equals(Buffer.from([0x54, 0x43, 2, OBJECT_TYPE[kind], 0]));
}

export function assertNewFormat(bytes: Buffer | null | undefined, kind: NewFormatKind): void {
  const length = bytes?.length ?? 0;
  const rightLength = kind === 'ownerWrap' ? length === OWNER_WRAP_LENGTH : length >= MIN_LENGTH;
  if (!rightLength || !hasNewFormatHeader(bytes, kind)) throw contentFormatRejected();
}

/** Goes by the stored data, not by who is asking or which switch is on. */
export const isNewFormatCapsule = (capsule: { ownerKeyWrap: Buffer | null; contentDocEnc: Buffer | null }): boolean =>
  hasNewFormatHeader(capsule.ownerKeyWrap, 'ownerWrap') || hasNewFormatHeader(capsule.contentDocEnc, 'content');

/** How a write names the letter it replaces or seals. */
export const contentDigest = (stored: Buffer | null): string | null =>
  stored ? createHash('sha256').update(stored).digest('base64url') : null;

export function assertNamesStoredContent(named: string | null | undefined, stored: Buffer | null): void {
  if (named === undefined || named !== contentDigest(stored)) throw staleWrite();
}
