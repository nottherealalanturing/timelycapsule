/** SHA-256, HMAC and HKDF from one pure-JavaScript library, so every platform computes the same bytes.
 *  An app may register a platform SHA-256 for large inputs (see ../native-adapters.ts). */
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { nativeAdapters } from '../native-adapters';
import { utf8 } from './bytes';

export function sha256(data: Uint8Array): Uint8Array {
  return nativeAdapters.sha256 ? nativeAdapters.sha256(data) : nobleSha256(data);
}

export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  return hmac(nobleSha256, key, data);
}

/** HKDF-SHA256 with a 32-byte output. An absent salt is the zero-length salt of RFC 5869. */
export function hkdf32(ikm: Uint8Array, info: string, salt?: Uint8Array): Uint8Array {
  return hkdf(nobleSha256, ikm, salt, utf8(info), 32);
}
