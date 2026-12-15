/** Recovery key text form: 26 Crockford base32 characters of key and 2 check characters, in groups of four. */
import { decodeBase32, encodeBase32 } from '../base32';
import { concatBytes, utf8 } from './bytes';
import { sha256 } from './hash';
import { random16 } from './random';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export const generateRecoveryKey = (): Uint8Array => random16();

function checkCharacters(key: Uint8Array): string {
  const digest = sha256(concatBytes(utf8('tc.rk-check.v1'), new Uint8Array([0]), key));
  const value = (digest[0]! << 2) | (digest[1]! >> 6);
  return ALPHABET[value >> 5]! + ALPHABET[value & 31]!;
}

export function formatRecoveryKey(key: Uint8Array): string {
  if (key.length !== 16) throw new Error('A recovery key is 16 bytes');
  return (encodeBase32(key) + checkCharacters(key)).match(/.{1,4}/g)!.join('-');
}

export class RecoveryKeyFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecoveryKeyFormatError';
  }
}

/** Strict: unknown characters, a wrong length or a failed check are reported, never skipped. */
export function parseRecoveryKey(input: string): Uint8Array {
  const text = input.toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if ([...text].some((c) => !ALPHABET.includes(c))) {
    throw new RecoveryKeyFormatError('That code has a character a recovery key never uses.');
  }
  if (text.length !== 28) throw new RecoveryKeyFormatError('A recovery key has 28 characters.');
  const data = text.slice(0, 26);
  if ((ALPHABET.indexOf(data[25]!) & 0b11) !== 0) throw new RecoveryKeyFormatError('That recovery key was typed incorrectly.');
  const key = decodeBase32(data);
  if (checkCharacters(key) !== text.slice(26)) throw new RecoveryKeyFormatError('That recovery key was typed incorrectly.');
  return key;
}
