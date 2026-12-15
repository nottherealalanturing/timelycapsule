/**
 * Everything a client does with a capsule's key and ciphertext, shared by the
 * website and the app so both apply the same checks.
 *
 * The context checked here always comes from what the person asked for (the
 * page's capsule ID, or the IDs in a link), never from the response being
 * checked.
 *
 * Older accounts and older links can be read. Writers accept only keys that
 * came from new-format data (see capsule-keys.ts). The one older write is a
 * recipient replying through an older link, who has no other key.
 */
import { encryptBytes } from '../aes';
import { generateCapsuleKey, unwrapCapsuleKeyForOwner, unwrapCapsuleKeyWithPassphrase } from '../capsule-key';
import { isRegisteredCapsuleKey, registerCapsuleKey, requireCapsuleKey } from './capsule-keys';
import { attachmentEntry, compareAttachments, matchesSealedBytes, readSealedMarker, withSealedMarker, type AttachmentReport, type SealedAttachment, type SealedMarker } from './attachments';
import { concatBytes, fromBase64Url, toBase64Url, utf8, uuidToBytes } from './bytes';
import { decryptOrFail } from './envelope';
import { sha256 } from './hash';
import type { KeysetBundle, VerifiedKeyset } from './keyset';
import { buildRecipientLink, parseLinkFragment, passphraseFragment, standardFragment, type ParsedLink } from './links';
import { openContent, openLinkPassphrase, openLocalDraft, openMedia, openOwnerWrap, openReply, sealContent, sealLinkPassphrase, sealLocalDraft, sealMedia, sealOwnerWrap, sealReply, type PassphraseKind, type ReplyAuthorName } from './objects';
import { randomUuid } from './random';

// ── Keys in memory ────────────────────────────────────────────────────────

/** An account with new-format keys, unlocked. */
export interface UnlockedKeys {
  kind: 'v2';
  userId: string;
  masterKey: Uint8Array;
  keyset: VerifiedKeyset;
  bundle: KeysetBundle;
}

/** An older account. It can read what it has. Its capsule keys are never registered, so every writer refuses them. */
export interface LegacyKeys {
  kind: 'legacy';
  userId: string;
  masterKey: Uint8Array;
}
export type OwnerKeys = UnlockedKeys | LegacyKeys;

export const toUnlockedKeys = (userId: string, masterKey: Uint8Array, bundle: KeysetBundle, keyset: VerifiedKeyset): UnlockedKeys => ({
  kind: 'v2',
  userId,
  masterKey,
  keyset,
  bundle,
});

/** The server sends key data as base64url. */
export function bundleFromWire(wire: {
  chain: { state: string; tag: string }[];
  envelope: string;
  wrappedAuthKey: string;
}): KeysetBundle {
  return {
    chain: wire.chain.map((e) => ({ state: fromBase64Url(e.state), tag: fromBase64Url(e.tag) })),
    envelope: fromBase64Url(wire.envelope),
    wrappedAuthKey: fromBase64Url(wire.wrappedAuthKey),
  };
}

export class CapsuleVerificationError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join(' '));
    this.name = 'CapsuleVerificationError';
  }
}

export const toStandardBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
// Anything received is decoded with `fromBase64Url`, which takes either alphabet.

/** Decrypted content that is not what it should be. The message never includes any of it, and there is no cause. */
export class UnreadableContentError extends Error {
  constructor() {
    super('The content could not be read.');
    this.name = 'UnreadableContentError';
  }
}

/** The server offered a version of a letter older than, or different from, the one this device has seen. */
export class StaleDraftError extends Error {
  constructor() {
    super('This is not the latest version of the letter.');
    this.name = 'StaleDraftError';
  }
}

function decodeJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new UnreadableContentError(); // a parser's message quotes its input
  }
}
const encodeJson = (value: unknown): Uint8Array => utf8(JSON.stringify(value));

// ── Older format, read side ───────────────────────────────────────────────

/** Older data: IV(12) then ciphertext and tag, no header and no bound context. */
const openOlderBytes = (key: Uint8Array, combined: Uint8Array) => decryptOrFail(key, combined.slice(0, 12), combined.slice(12));

export async function openOlderLetter(capsuleKey: Uint8Array, contentDocEnc: string): Promise<unknown> {
  return decodeJson(await openOlderBytes(capsuleKey, fromBase64Url(contentDocEnc)));
}

/** Capsules made before this format could keep a passphrase-protected key on the server. Only an older link may use it. */
export const openOlderPassphraseSeal = (passphrase: string, wrappedKeyB64: string) =>
  unwrapCapsuleKeyWithPassphrase(wrappedKeyB64, passphrase);

// ── The owner ─────────────────────────────────────────────────────────────

export async function ownerWrapFor(keys: UnlockedKeys, capsuleId: string, capsuleKey: Uint8Array): Promise<string> {
  requireCapsuleKey(capsuleKey);
  return toStandardBase64(await sealOwnerWrap(keys.masterKey, keys.keyset.current.keysetId, capsuleId, capsuleKey));
}

export async function newCapsuleKey(keys: UnlockedKeys, capsuleId: string): Promise<{ capsuleKey: Uint8Array; ownerKeyWrap: string }> {
  const capsuleKey = registerCapsuleKey(generateCapsuleKey());
  return { capsuleKey, ownerKeyWrap: await ownerWrapFor(keys, capsuleId, capsuleKey) };
}

export async function openCapsuleKey(keys: OwnerKeys, capsuleId: string, ownerKeyWrap: string): Promise<Uint8Array> {
  if (keys.kind === 'legacy') return unwrapCapsuleKeyForOwner(ownerKeyWrap, keys.masterKey);
  return registerCapsuleKey(await openOwnerWrap(keys.masterKey, keys.keyset.current.keysetId, capsuleId, fromBase64Url(ownerKeyWrap)));
}

// ── Guests ────────────────────────────────────────────────────────────────

/**
 * A guest has no account key, so the capsule key itself stays on the device until the capsule is claimed. The stored
 * record names the format and the capsule: an older guest key (bare bytes) can never be restored as a writing key.
 */
const GUEST_KEY_PREFIX = 'tc2.guest.';

export function newGuestCapsuleKey(capsuleId: string): { capsuleKey: Uint8Array; record: string } {
  uuidToBytes(capsuleId);
  const capsuleKey = registerCapsuleKey(generateCapsuleKey());
  return { capsuleKey, record: `${GUEST_KEY_PREFIX}${capsuleId.toLowerCase()}.${toBase64Url(capsuleKey)}` };
}

export function restoreGuestCapsuleKey(record: string, capsuleId: string): Uint8Array {
  const expected = `${GUEST_KEY_PREFIX}${capsuleId.toLowerCase()}.`;
  const encoded = record.startsWith(expected) ? record.slice(expected.length) : '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(encoded)) throw new Error('This is not a saved key for this capsule');
  return registerCapsuleKey(fromBase64Url(encoded));
}

// ── Letters and their versions ────────────────────────────────────────────

/**
 * The newest version of a capsule's letter that this device has seen. Keep it on the device, per capsule, and only
 * once the server has accepted that version. Every write and every owner read takes it.
 */
export interface DraftPin {
  capsuleId: string;
  revision: number;
  /** base64url SHA-256 of the encrypted letter. */
  hash: string;
}

export interface WrittenLetter {
  contentDocEnc: string;
  pin: DraftPin;
}

const REVISION = 'tcRev';

const pinFor = (capsuleId: string, pin: DraftPin | null): DraftPin | null => {
  if (pin === undefined || (pin && pin.capsuleId !== capsuleId)) throw new Error('A version record for this capsule, or null, is required');
  return pin;
};

/**
 * `after` is the version being replaced: the pin from opening or last writing this letter, or null for the first
 * write. The letter carries its version number inside the ciphertext.
 */
export async function encryptLetter(capsuleKey: Uint8Array, capsuleId: string, letter: object, after: DraftPin | null): Promise<WrittenLetter> {
  requireCapsuleKey(capsuleKey);
  const revision = (pinFor(capsuleId, after)?.revision ?? 0) + 1;
  const blob = await sealContent(capsuleKey, capsuleId, encodeJson({ ...letter, [REVISION]: revision }));
  return { contentDocEnc: toStandardBase64(blob), pin: { capsuleId, revision, hash: toBase64Url(sha256(blob)) } };
}

/** Opens a new-format letter and refuses one older than, or different at the same version from, `seen`. */
async function readLetter(capsuleKey: Uint8Array, capsuleId: string, contentDocEnc: string, seen: DraftPin | null) {
  const expected = pinFor(capsuleId, seen);
  const blob = fromBase64Url(contentDocEnc);
  const value = decodeJson(await openContent(capsuleKey, capsuleId, blob));
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new UnreadableContentError();
  const { [REVISION]: revision, ...letter } = value as Record<string, unknown>;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) throw new UnreadableContentError();
  const pin: DraftPin = { capsuleId, revision, hash: toBase64Url(sha256(blob)) };
  if (expected && (revision < expected.revision || (revision === expected.revision && pin.hash !== expected.hash))) {
    throw new StaleDraftError();
  }
  return { letter, pin };
}

// ── What has been opened ──────────────────────────────────────────────────

export interface ServedEnclosure {
  id: string;
  released: boolean;
}

export interface OpenedLetter {
  letter: unknown;
  /** Set for a sealed new-format capsule: what it was sealed with, against what is served. */
  attachments: AttachmentReport | null;
  /** Things the person should be told. Empty means the checks that were made passed. */
  problems: string[];
  older: boolean;
  /** For a new-format letter opened by its owner: keep this as the version seen. */
  pin: DraftPin | null;
  /** False when there was no earlier pin to compare with, so an old version would not be noticed. */
  versionChecked: boolean;
}

/**
 * What an opened letter allows its files to be checked against. Held here, not on the object handed out, so a
 * caller cannot leave the sealed list out or change it.
 */
const openedContexts = new WeakMap<OpenedLetter, { capsuleKey: Uint8Array; capsuleId: string; older: boolean; marker: SealedMarker | null }>();

function opened(result: OpenedLetter, capsuleKey: Uint8Array, capsuleId: string, marker: SealedMarker | null): OpenedLetter {
  openedContexts.set(result, {
    capsuleKey,
    capsuleId,
    older: result.older,
    marker: marker && { ...marker, attachments: marker.attachments.map((a) => ({ ...a })) },
  });
  return result;
}

const sealedMarkerOf = (letter: unknown, sealedRequired: boolean): SealedMarker | null => {
  const marker = readSealedMarker(letter);
  if (!marker && sealedRequired) throw new CapsuleVerificationError(['This is not the letter that was sealed.']);
  return marker;
};

const compareServed = (marker: SealedMarker | null, served: ServedEnclosure[]): AttachmentReport | null =>
  marker && compareAttachments(marker, served.map((m) => ({ mediaId: m.id, released: m.released })));

const requireServed = (served: ServedEnclosure[]) => {
  if (!Array.isArray(served)) throw new Error('The list of stored attachments is required');
};

/**
 * The owner's view of a letter. `capsuleId` is the one the page asked for, `served` the attachments the server
 * lists, and `seen` this device's version record.
 */
export async function openOwnerLetter(
  keys: OwnerKeys,
  capsuleId: string,
  capsule: { state: string; ownerKeyWrap: string; contentDocEnc: string | null },
  served: ServedEnclosure[],
  seen: DraftPin | null,
): Promise<OpenedLetter> {
  requireServed(served);
  const capsuleKey = await openCapsuleKey(keys, capsuleId, capsule.ownerKeyWrap);
  const older = keys.kind === 'legacy';
  const empty = { attachments: null, problems: [], older, pin: null };
  if (capsule.contentDocEnc === null) {
    // Only a draft can have no letter yet, and not one this device has already seen written.
    if (capsule.state !== 'draft') throw new CapsuleVerificationError(['The sealed letter is missing.']);
    if (!older && pinFor(capsuleId, seen)) throw new StaleDraftError();
    return opened({ ...empty, letter: null, versionChecked: false }, capsuleKey, capsuleId, null);
  }
  if (older) {
    const letter = await openOlderLetter(capsuleKey, capsule.contentDocEnc);
    return opened({ ...empty, letter, versionChecked: false }, capsuleKey, capsuleId, null);
  }
  const { letter, pin } = await readLetter(capsuleKey, capsuleId, capsule.contentDocEnc, seen);
  // The state comes from the server, so a sealed list inside the letter is checked whatever it says.
  const marker = sealedMarkerOf(letter, capsule.state !== 'draft');
  const attachments = compareServed(marker, served);
  return opened(
    { letter, attachments, problems: attachments?.problems ?? [], older: false, pin, versionChecked: seen !== null },
    capsuleKey,
    capsuleId,
    marker,
  );
}

/**
 * A copy gets its own key. The server makes an empty draft; the text is opened
 * here and encrypted again for the new capsule. Attachments are not copied.
 */
export async function copyLetterToDraft(
  keys: UnlockedKeys,
  source: { id: string; state: string; ownerKeyWrap: string | null; contentDocEnc: string | null },
  copyId: string,
  seen: DraftPin | null,
): Promise<{ ownerKeyWrap: string; contentDocEnc?: string; pin?: DraftPin }> {
  const { capsuleKey, ownerKeyWrap } = await newCapsuleKey(keys, copyId);
  if (!source.ownerKeyWrap || !source.contentDocEnc) return { ownerKeyWrap };
  const sourceKey = await openCapsuleKey(keys, source.id, source.ownerKeyWrap);
  const { letter } = await readLetter(sourceKey, source.id, source.contentDocEnc, seen);
  sealedMarkerOf(letter, source.state !== 'draft');
  delete letter.tcSealed;
  return { ownerKeyWrap, ...(await encryptLetter(capsuleKey, copyId, letter, null)) };
}

// ── Attachments ───────────────────────────────────────────────────────────

/** The identifier is chosen first because it is part of what the encryption binds. */
export async function encryptAttachment(capsuleKey: Uint8Array, capsuleId: string, bytes: Uint8Array, mediaId = randomUuid()) {
  requireCapsuleKey(capsuleKey);
  return { mediaId, blob: await sealMedia(capsuleKey, capsuleId, mediaId, bytes) };
}

/**
 * Opens one downloaded file of a letter that has been opened. If that letter is sealed, a file it does not name,
 * or whose bytes differ, is not opened.
 */
export async function openAttachment(from: OpenedLetter, mediaId: string, ciphertext: Uint8Array): Promise<Uint8Array> {
  const context = openedContexts.get(from);
  if (!context) throw new CapsuleVerificationError(['Open the letter before its files.']);
  if (context.older) return openOlderBytes(context.capsuleKey, ciphertext);
  if (context.marker) {
    const expected = context.marker.attachments.find((a) => a.mediaId === mediaId);
    if (!expected) throw new CapsuleVerificationError(['This file was not sealed with the capsule.']);
    if (!matchesSealedBytes(expected, ciphertext)) {
      throw new CapsuleVerificationError(['This file is not the one sealed with the capsule.']);
    }
  }
  return openMedia(context.capsuleKey, context.capsuleId, mediaId, ciphertext);
}

/**
 * The final letter of a capsule being sealed. Every stored file is fetched with
 * `load`, one at a time, opened and hashed, so the list inside the letter
 * describes what is really there.
 */
export async function buildSealedLetter(
  capsuleKey: Uint8Array,
  capsuleId: string,
  letter: object,
  mediaIds: readonly string[],
  load: (mediaId: string) => Promise<Uint8Array>,
  after: DraftPin | null,
): Promise<WrittenLetter> {
  requireCapsuleKey(capsuleKey);
  if (new Set(mediaIds).size !== mediaIds.length) throw new Error('An attachment is listed twice');
  const entries: SealedAttachment[] = [];
  for (const mediaId of mediaIds) {
    const ciphertext = await load(mediaId);
    await openMedia(capsuleKey, capsuleId, mediaId, ciphertext);
    entries.push(attachmentEntry(mediaId, ciphertext));
  }
  return encryptLetter(capsuleKey, capsuleId, withSealedMarker(letter, entries), after);
}

// ── Drafts kept on the device ─────────────────────────────────────────────

export const encryptLocalDraft = (keys: UnlockedKeys, capsuleId: string, bytes: Uint8Array) =>
  sealLocalDraft(keys.masterKey, keys.keyset.current.keysetId, capsuleId, bytes);
export const decryptLocalDraft = (keys: UnlockedKeys, capsuleId: string, blob: Uint8Array) =>
  openLocalDraft(keys.masterKey, keys.keyset.current.keysetId, capsuleId, blob);

// ── Links ─────────────────────────────────────────────────────────────────

export interface PassphraseChoice {
  passphrase: string;
  kind: PassphraseKind;
  hint: string;
}

/** Built on the device and given to the owner to send. It is never sent to the API. */
export async function buildShareLink(input: {
  origin: string;
  token: string;
  capsuleKey: Uint8Array;
  capsuleId: string;
  recipientId: string;
  passphrase: PassphraseChoice | null;
}): Promise<string> {
  const { origin, token, capsuleKey, capsuleId, recipientId } = input;
  requireCapsuleKey(capsuleKey);
  if (!input.passphrase) return buildRecipientLink(origin, token, standardFragment(capsuleKey, capsuleId, recipientId));
  const { passphrase, kind, hint } = input.passphrase;
  const protectedKey = await sealLinkPassphrase(passphrase, { capsuleId, recipientId, kind, hint }, capsuleKey);
  return buildRecipientLink(origin, token, passphraseFragment({ protectedKey, kind, hint, capsuleId, recipientId }));
}

// ── The recipient ─────────────────────────────────────────────────────────

export const readRecipientLink = (fragment: string): ParsedLink | null => parseLinkFragment(fragment);

export async function recipientCapsuleKey(link: ParsedLink, passphrase: string | null): Promise<Uint8Array> {
  if (link.format !== 'v2-passphrase') return link.capsuleKey;
  if (passphrase === null) throw new Error('A passphrase is needed');
  return registerCapsuleKey(await openLinkPassphrase(passphrase, link, link.protectedKey));
}

/** The link decides the format. A new link never accepts older ciphertext, whatever the server sends. */
export async function openRecipientLetter(
  link: ParsedLink,
  capsuleKey: Uint8Array,
  contentDocEnc: string,
  served: ServedEnclosure[],
): Promise<OpenedLetter> {
  requireServed(served);
  const rest = { pin: null, versionChecked: false };
  if (link.format === 'legacy') {
    const letter = await openOlderLetter(capsuleKey, contentDocEnc);
    return opened({ ...rest, letter, attachments: null, problems: [], older: true }, capsuleKey, '', null);
  }
  const { letter } = await readLetter(capsuleKey, link.capsuleId, contentDocEnc, null);
  const marker = sealedMarkerOf(letter, true);
  const attachments = compareServed(marker, served);
  return opened({ ...rest, letter, attachments, problems: attachments!.problems, older: false }, capsuleKey, link.capsuleId, marker);
}

// ── Replies ───────────────────────────────────────────────────────────────

export type ReplyThread =
  | { older: false; capsuleKey: Uint8Array; capsuleId: string; recipientId: string }
  | { older: true; capsuleKey: Uint8Array };

/** The recipient's side of a thread. An older link carries no identifiers. */
export function replyThreadFromLink(link: ParsedLink, capsuleKey: Uint8Array): ReplyThread {
  return link.format === 'legacy'
    ? { older: true, capsuleKey }
    : { older: false, capsuleKey, capsuleId: link.capsuleId, recipientId: link.recipientId };
}

export async function encryptReply(thread: ReplyThread, author: ReplyAuthorName, text: string) {
  const body = utf8(text);
  const messageId = randomUuid();
  if (thread.older) {
    if (author !== 'recipient') throw new Error('The sender cannot reply on an older capsule');
    if (isRegisteredCapsuleKey(thread.capsuleKey)) throw new Error('A current capsule cannot be written in the older format');
    const { iv, ciphertext } = await encryptBytes(thread.capsuleKey, body);
    return { messageId, bodyEnc: toStandardBase64(concatBytes(iv, ciphertext)) };
  }
  requireCapsuleKey(thread.capsuleKey);
  const context = { capsuleId: thread.capsuleId, recipientId: thread.recipientId, author, messageId };
  return { messageId, bodyEnc: toStandardBase64(await sealReply(thread.capsuleKey, context, body)) };
}

export async function decryptReply(
  thread: ReplyThread,
  reply: { id: string; author: 'sender' | 'recipient'; bodyEnc: string },
): Promise<string> {
  const opened = thread.older
    ? await openOlderBytes(thread.capsuleKey, fromBase64Url(reply.bodyEnc))
    : await openReply(
        thread.capsuleKey,
        {
          capsuleId: thread.capsuleId,
          recipientId: thread.recipientId,
          author: reply.author === 'sender' ? 'owner' : 'recipient',
          messageId: reply.id,
        },
        fromBase64Url(reply.bodyEnc),
      );
  return new TextDecoder().decode(opened);
}
