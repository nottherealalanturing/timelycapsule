/** One function per kind of encrypted object, with its fixed key derivation and bound context. */
import { utf8, uuidToBytes } from './bytes';
import { ObjectType, openWithKey, openWithSecret, sealWithKey, sealWithSecret } from './envelope';
import { hkdf32, sha256 } from './hash';
import { CUSTOM_LINK_PASSPHRASE_MIN_CODE_POINTS, newPassphraseProblem, passphraseBytes } from './text';
import { GENERATED_CODE_LENGTH } from './passphrase-code';

const capsuleSubkey = (capsuleKey: Uint8Array, use: 'content' | 'media' | 'reply') => hkdf32(capsuleKey, `tc/v2/${use}`);
export const masterSubkey = (
  masterKey: Uint8Array,
  use: 'owner-wrap' | 'auth-key-wrap' | 'local-draft' | 'keyset-state',
) => hkdf32(masterKey, `tc/v2/${use}`);

export const ReplyAuthorCode = { owner: 1, recipient: 2 } as const;
export type ReplyAuthorName = keyof typeof ReplyAuthorCode;

export const sealContent = (key: Uint8Array, capsuleId: string, plaintext: Uint8Array) =>
  sealWithKey(ObjectType.content, capsuleSubkey(key, 'content'), [uuidToBytes(capsuleId)], plaintext);
export const openContent = (key: Uint8Array, capsuleId: string, blob: Uint8Array) =>
  openWithKey(ObjectType.content, capsuleSubkey(key, 'content'), [uuidToBytes(capsuleId)], blob);

export const sealMedia = (key: Uint8Array, capsuleId: string, mediaId: string, plaintext: Uint8Array) =>
  sealWithKey(ObjectType.media, capsuleSubkey(key, 'media'), [uuidToBytes(capsuleId), uuidToBytes(mediaId)], plaintext);
export const openMedia = (key: Uint8Array, capsuleId: string, mediaId: string, blob: Uint8Array) =>
  openWithKey(ObjectType.media, capsuleSubkey(key, 'media'), [uuidToBytes(capsuleId), uuidToBytes(mediaId)], blob);

export interface ReplyContext {
  capsuleId: string;
  recipientId: string;
  author: ReplyAuthorName;
  messageId: string;
}
const replyFields = (c: ReplyContext) => [
  uuidToBytes(c.capsuleId),
  uuidToBytes(c.recipientId),
  new Uint8Array([ReplyAuthorCode[c.author]]),
  uuidToBytes(c.messageId),
];
export const sealReply = (key: Uint8Array, context: ReplyContext, plaintext: Uint8Array) =>
  sealWithKey(ObjectType.reply, capsuleSubkey(key, 'reply'), replyFields(context), plaintext);
export const openReply = (key: Uint8Array, context: ReplyContext, blob: Uint8Array) =>
  openWithKey(ObjectType.reply, capsuleSubkey(key, 'reply'), replyFields(context), blob);

const ownerFields = (keysetId: string, capsuleId: string) => [uuidToBytes(keysetId), uuidToBytes(capsuleId)];
export const sealOwnerWrap = (masterKey: Uint8Array, keysetId: string, capsuleId: string, capsuleKey: Uint8Array) =>
  sealWithKey(ObjectType.ownerWrap, masterSubkey(masterKey, 'owner-wrap'), ownerFields(keysetId, capsuleId), capsuleKey);
export const openOwnerWrap = (masterKey: Uint8Array, keysetId: string, capsuleId: string, blob: Uint8Array) =>
  openWithKey(ObjectType.ownerWrap, masterSubkey(masterKey, 'owner-wrap'), ownerFields(keysetId, capsuleId), blob);

const envelopeFields = (keysetId: string, envelopeId: string) => [uuidToBytes(keysetId), uuidToBytes(envelopeId)];
export const sealRecoveryEnvelope = (recoveryKey: Uint8Array, keysetId: string, envelopeId: string, masterKey: Uint8Array) =>
  sealWithSecret(ObjectType.recoveryEnvelope, recoveryKey, envelopeFields(keysetId, envelopeId), masterKey);
export const openRecoveryEnvelope = (recoveryKey: Uint8Array, keysetId: string, envelopeId: string, blob: Uint8Array) =>
  openWithSecret(ObjectType.recoveryEnvelope, recoveryKey, envelopeFields(keysetId, envelopeId), blob);

const deviceFields = (keysetId: string, recordId: string) => [uuidToBytes(keysetId), uuidToBytes(recordId)];
export const sealDeviceInner = (passphrase: string, keysetId: string, recordId: string, payload: Uint8Array) =>
  sealWithSecret(ObjectType.deviceInner, passphraseBytes(passphrase), deviceFields(keysetId, recordId), payload);
export const openDeviceInner = (passphrase: string, keysetId: string, recordId: string, blob: Uint8Array) =>
  openWithSecret(ObjectType.deviceInner, passphraseBytes(passphrase), deviceFields(keysetId, recordId), blob);

const authFields = (keysetId: string, publicKey: Uint8Array) => [uuidToBytes(keysetId), sha256(publicKey)];
export const sealAuthKey = (masterKey: Uint8Array, keysetId: string, publicKey: Uint8Array, privateKey: Uint8Array) =>
  sealWithKey(ObjectType.authKeyWrap, masterSubkey(masterKey, 'auth-key-wrap'), authFields(keysetId, publicKey), privateKey);
export const openAuthKey = (masterKey: Uint8Array, keysetId: string, publicKey: Uint8Array, blob: Uint8Array) =>
  openWithKey(ObjectType.authKeyWrap, masterSubkey(masterKey, 'auth-key-wrap'), authFields(keysetId, publicKey), blob);

export type PassphraseKind = 1 | 2; // 1 generated, 2 chosen by the user
export interface LinkPassphraseContext {
  capsuleId: string;
  recipientId: string;
  kind: PassphraseKind;
  hint: string;
}
export const hintBytes = (hint: string): Uint8Array => utf8(hint.normalize('NFC'));
const linkFields = (c: LinkPassphraseContext) => [
  uuidToBytes(c.capsuleId),
  uuidToBytes(c.recipientId),
  new Uint8Array([c.kind]),
  sha256(hintBytes(c.hint)),
];
/** A generated code is read the same however it is typed: width, case, spaces, dashes and look-alikes. */
export function canonicalLinkPassphrase(input: string, kind: PassphraseKind): string {
  if (kind === 2) return input;
  return input
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[\s\-\u2010-\u2015\u2212]+/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

const linkSecret = (passphrase: string, kind: PassphraseKind) => passphraseBytes(canonicalLinkPassphrase(passphrase, kind));
const GENERATED_CODE = new RegExp(`^[0-9A-HJKMNP-TV-Z]{${GENERATED_CODE_LENGTH}}$`);

/**
 * The protected key travels in a link, so anyone holding that link can guess offline for as long as they like.
 * The strength rule is therefore enforced here and not left to each screen.
 */
export async function sealLinkPassphrase(passphrase: string, context: LinkPassphraseContext, capsuleKey: Uint8Array): Promise<Uint8Array> {
  if (capsuleKey.length !== 32) throw new Error('A capsule key is 32 bytes');
  if (context.kind === 1) {
    if (!GENERATED_CODE.test(canonicalLinkPassphrase(passphrase, 1))) throw new Error('Not a generated passphrase');
  } else {
    const problem = newPassphraseProblem(passphrase, CUSTOM_LINK_PASSPHRASE_MIN_CODE_POINTS);
    if (problem) throw new Error(problem);
  }
  return sealWithSecret(ObjectType.linkPassphrase, linkSecret(passphrase, context.kind), linkFields(context), capsuleKey);
}
export const openLinkPassphrase = (passphrase: string, context: LinkPassphraseContext, blob: Uint8Array) =>
  openWithSecret(ObjectType.linkPassphrase, linkSecret(passphrase, context.kind), linkFields(context), blob);

export const sealLocalDraft = (masterKey: Uint8Array, keysetId: string, capsuleId: string, plaintext: Uint8Array) =>
  sealWithKey(ObjectType.localDraft, masterSubkey(masterKey, 'local-draft'), ownerFields(keysetId, capsuleId), plaintext);
export const openLocalDraft = (masterKey: Uint8Array, keysetId: string, capsuleId: string, blob: Uint8Array) =>
  openWithKey(ObjectType.localDraft, masterSubkey(masterKey, 'local-draft'), ownerFields(keysetId, capsuleId), blob);
