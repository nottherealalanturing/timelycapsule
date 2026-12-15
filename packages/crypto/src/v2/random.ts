/** All randomness comes from the platform generator in ../random (WebCrypto on web, libsodium on mobile). */
import { generateAesKey, generateIv, generateSalt } from '../random';
import { bytesToUuid } from './bytes';

export const random16 = (): Uint8Array => generateSalt();
export const random32 = (): Uint8Array => generateAesKey();
export const randomIv = (): Uint8Array => generateIv();

export function randomUuid(): string {
  const b = random16();
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  return bytesToUuid(b);
}
