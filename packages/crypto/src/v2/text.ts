/**
 * `tc-text-1`: how a typed passphrase becomes the bytes given to Argon2id.
 * The same on every platform, so the same phrase always derives the same key.
 */
import { utf8 } from './bytes';

export const DEVICE_PASSPHRASE_MIN_CODE_POINTS = 10;
export const PASSPHRASE_MAX_BYTES = 1024;
export const CUSTOM_LINK_PASSPHRASE_MIN_CODE_POINTS = 14;

/** Unicode general category Zs, listed so no engine support for property escapes is needed here. */
const SPACE_SEPARATORS = /[\u0020\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
// Control characters, the BMP private-use area, and the supplementary private-use planes (high surrogates DB80-DBFF).
// eslint-disable-next-line no-control-regex -- control characters are exactly what is being refused
const CONTROL_OR_PRIVATE = /[\u0000-\u001f\u007f-\u009f\ue000-\uf8ff]|[\udb80-\udbff][\udc00-\udfff]/;

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function unassignedPattern(): RegExp | null {
  try {
    return new RegExp('\\p{Cn}', 'u');
  } catch {
    return null; // engine without Unicode property escapes
  }
}

export function normalizePassphrase(input: string): string {
  if (hasLoneSurrogate(input)) throw new Error('Passphrase contains an invalid character');
  return input.replace(SPACE_SEPARATORS, ' ').normalize('NFKC').replace(/^ +| +$/g, '');
}

export function passphraseBytes(input: string): Uint8Array {
  const normalized = normalizePassphrase(input);
  if (!normalized) throw new Error('Passphrase is empty');
  const bytes = utf8(normalized);
  if (bytes.length > PASSPHRASE_MAX_BYTES) throw new Error('Passphrase is too long');
  return bytes;
}

// Stems that add nothing to a guess, and orders that people type straight along.
const COMMON_WORDS = /passphrase|password|passw0rd|timelycapsule|qwerty|letmein|iloveyou|welcome|admin/g;
const SEQUENCES = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const MIN_PARTS = 6;

const follows = (a: string, b: string): boolean =>
  a === b || SEQUENCES.some((s) => s.includes(a + b) || s.includes(b + a));

/**
 * Refuses the obviously guessable: a short unit repeated, a handful of characters, keyboard or alphabet runs, and
 * common words padded out. It is not a strength estimate and has no dictionary.
 */
export function isEasilyGuessed(normalized: string): boolean {
  const points = Array.from(normalized.toLowerCase());
  for (let period = 1; period <= points.length / 2; period += 1) {
    if (points.every((c, i) => c === points[i % period])) return true;
  }
  const rest = Array.from(points.join('').replace(COMMON_WORDS, ''));
  const parts = rest.filter((c, i) => i === 0 || !follows(rest[i - 1]!, c)).length;
  return new Set(rest).size < 5 || parts < MIN_PARTS;
}

/** Checks applied only when a passphrase is being set. Returns a sentence to show, or null. */
export function newPassphraseProblem(input: string, minCodePoints: number): string | null {
  let normalized: string;
  try {
    normalized = normalizePassphrase(input);
  } catch {
    return 'That contains a character we can’t use.';
  }
  const unassigned = unassignedPattern();
  if (CONTROL_OR_PRIVATE.test(normalized) || (unassigned && unassigned.test(normalized))) {
    return 'That contains a character we can’t use.';
  }
  if (Array.from(normalized).length < minCodePoints) return `Use at least ${minCodePoints} characters.`;
  if (utf8(normalized).length > PASSPHRASE_MAX_BYTES) return 'That is too long.';
  if (isEasilyGuessed(normalized)) return 'That is too easy to guess. Use several unrelated words.';
  return null;
}
