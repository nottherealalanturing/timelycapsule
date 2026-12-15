/**
 * The generated link passphrase: 13 random characters from a 32-character set
 * (65 bits), in groups. Read the same however it is typed.
 */
import { random32 } from './random';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const GENERATED_CODE_LENGTH = 13;

export function generateLinkPassphrase(): string {
  const bytes = random32();
  // 32 divides 256, so taking five bits of each byte is uniform.
  const chars = Array.from(bytes.slice(0, GENERATED_CODE_LENGTH), (b) => ALPHABET[b & 31]!).join('');
  return chars.match(/.{1,4}/g)!.join('-');
}
