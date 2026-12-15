/**
 * Recipient link fragments. The part after "#" is never sent to a server, and
 * no API accepts it.
 *   #k2=<key>&c=<capsuleId>&r=<recipientId>
 *   #p2=<protected key>&t=<1|2>&c=<capsuleId>&r=<recipientId>[&h=<hint>]
 *   #k=<key>            capsules made before format v2
 */
import { decodeCapsuleKeyFromLink } from '../capsule-key';
import { registerCapsuleKey } from './capsule-keys';
import { bytesToUuid, fromBase64Url, toBase64Url, uuidToBytes } from './bytes';
import { hintBytes, type PassphraseKind } from './objects';

export const HINT_MAX_BYTES = 200;
const PROTECTED_KEY_LENGTH = 81;

export interface StandardLink {
  format: 'v2';
  capsuleKey: Uint8Array;
  capsuleId: string;
  recipientId: string;
}
export interface PassphraseLink {
  format: 'v2-passphrase';
  protectedKey: Uint8Array;
  kind: PassphraseKind;
  hint: string;
  capsuleId: string;
  recipientId: string;
}
export interface LegacyLink {
  format: 'legacy';
  capsuleKey: Uint8Array;
}
export type ParsedLink = StandardLink | PassphraseLink | LegacyLink;

const uuidParam = (uuid: string) => toBase64Url(uuidToBytes(uuid));

export function standardFragment(capsuleKey: Uint8Array, capsuleId: string, recipientId: string): string {
  if (capsuleKey.length !== 32) throw new Error('A capsule key is 32 bytes');
  return `k2=${toBase64Url(capsuleKey)}&c=${uuidParam(capsuleId)}&r=${uuidParam(recipientId)}`;
}

export function passphraseFragment(input: Omit<PassphraseLink, 'format'>): string {
  const hint = input.hint ? hintBytes(input.hint) : null;
  if (hint && hint.length > HINT_MAX_BYTES) throw new Error('The hint is too long');
  return (
    `p2=${toBase64Url(input.protectedKey)}&t=${input.kind}&c=${uuidParam(input.capsuleId)}&r=${uuidParam(input.recipientId)}` +
    (hint ? `&h=${toBase64Url(hint)}` : '')
  );
}

/**
 * New-format links live under /o/. Older links stay under /c/, which installed mobile apps claim; they cannot
 * read the new format, so a new link must not open in them. This library builds no older link.
 */
export function buildRecipientLink(origin: string, token: string, fragment: string): string {
  if (!/^(k2|p2)=/.test(fragment)) throw new Error('Only new-format links can be built');
  if (!/^[A-Za-z0-9_-]+$/.test(token)) throw new Error('Malformed access token');
  return `${origin.replace(/\/+$/, '')}/o/${token}#${fragment}`;
}

function decodeExact(value: string, bytes: number): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length !== Math.ceil((bytes * 4) / 3)) throw new Error('Malformed link');
  const out = fromBase64Url(value);
  if (out.length !== bytes || toBase64Url(out) !== value) throw new Error('Malformed link');
  return out;
}

/** Returns null for anything that is not exactly one of the three forms. */
export function parseLinkFragment(fragment: string): ParsedLink | null {
  const text = fragment.replace(/^#/, '');
  if (!text) return null;
  const params = new Map<string, string>();
  let repeated = false;
  let repeatedOlderKey = false;
  for (const pair of text.split('&')) {
    const at = pair.indexOf('=');
    const name = at < 0 ? pair : pair.slice(0, at);
    if (params.has(name)) {
      repeated = true;
      if (name === 'k') repeatedOlderKey = true;
    }
    params.set(name, at < 0 ? '' : pair.slice(at + 1));
  }
  const isV2 = params.has('k2') || params.has('p2');
  try {
    if (!isV2) {
      if (repeatedOlderKey || !params.has('k')) return null;
      const capsuleKey = decodeCapsuleKeyFromLink(text);
      return capsuleKey.length === 32 ? { format: 'legacy', capsuleKey } : null;
    }
    if (repeated || (params.has('k2') && params.has('p2'))) return null;
    const allowed = params.has('k2') ? ['k2', 'c', 'r'] : ['p2', 't', 'c', 'r', 'h'];
    if ([...params.keys()].some((name) => !allowed.includes(name))) return null;
    const capsuleId = bytesToUuid(decodeExact(params.get('c') ?? '', 16));
    const recipientId = bytesToUuid(decodeExact(params.get('r') ?? '', 16));
    if (params.has('k2')) {
      return { format: 'v2', capsuleKey: registerCapsuleKey(decodeExact(params.get('k2')!, 32)), capsuleId, recipientId };
    }
    const kind = params.get('t');
    if (kind !== '1' && kind !== '2') return null;
    let hint = '';
    if (params.has('h')) {
      const raw = fromBase64Url(params.get('h')!);
      if (raw.length === 0 || raw.length > HINT_MAX_BYTES || toBase64Url(raw) !== params.get('h')) return null;
      hint = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    }
    return {
      format: 'v2-passphrase',
      protectedKey: decodeExact(params.get('p2')!, PROTECTED_KEY_LENGTH),
      kind: kind === '1' ? 1 : 2,
      hint,
      capsuleId,
      recipientId,
    };
  } catch {
    return null;
  }
}
