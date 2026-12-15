/**
 * The published vectors were made without this library (see
 * scripts/generate-v2-test-vectors.mjs). The same checks run again with the
 * mobile AES implementation in native.test.ts.
 */
import { createPublicKey, verify as nodeVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { deriveKeyFromPassword } from '../kdf';
import { hkdf32 } from './hash';
import * as api from './index';
import * as objects from './objects';
import * as links from './links';
import type { PassphraseLink } from './links';

// The package's public surface, plus the internal functions these tests exercise directly.
const v2 = { ...api, ...objects, ...links };

vi.setConfig({ testTimeout: 60_000 });

const vectors = JSON.parse(readFileSync(new URL('../../test-vectors/v2.json', import.meta.url), 'utf8'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const bytes = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));
const i = vectors.inputs;
const o = vectors.objects;
const capsuleKey = bytes(i.capsuleKey);
const masterKey = bytes(i.masterKey);
const plain = bytes(i.plaintext);
const k = vectors.keyset;
const authPublic = bytes(i.authPublicKey);

describe('published v2 vectors', () => {
  it.each(vectors.text as { name: string; input: string; normalized: string; utf8: string; argon2id: string }[])(
    'passphrase text and Argon2id: $name',
    async (v) => {
      expect(v2.normalizePassphrase(v.input)).toBe(v.normalized);
      expect(hex(v2.passphraseBytes(v.input))).toBe(v.utf8);
      expect(hex(await deriveKeyFromPassword(v2.passphraseBytes(v.input), bytes(vectors.salt)))).toBe(v.argon2id);
    },
  );

  it('HKDF and recovery key text', () => {
    expect(hex(hkdf32(bytes(vectors.hkdf.ikm), vectors.hkdf.info))).toBe(vectors.hkdf.okm);
    expect(v2.formatRecoveryKey(bytes(vectors.recoveryKey.key))).toBe(vectors.recoveryKey.formatted);
    expect(hex(v2.parseRecoveryKey(vectors.recoveryKey.formatted))).toBe(vectors.recoveryKey.key);
  });

  it('opens a letter, an attachment, a reply, an owner wrap and a local draft', async () => {
    await expect(v2.openContent(capsuleKey, i.capsuleId, bytes(o.content))).resolves.toEqual(plain);
    await expect(v2.openMedia(capsuleKey, i.capsuleId, i.mediaId, bytes(o.media))).resolves.toEqual(plain);
    const reply = { capsuleId: i.capsuleId, recipientId: i.recipientId, author: 'recipient' as const, messageId: i.messageId };
    await expect(v2.openReply(capsuleKey, reply, bytes(o.reply))).resolves.toEqual(plain);
    await expect(v2.openOwnerWrap(masterKey, i.keysetId, i.capsuleId, bytes(o.ownerWrap))).resolves.toEqual(capsuleKey);
    await expect(v2.openLocalDraft(masterKey, i.keysetId, i.capsuleId, bytes(o.localDraft))).resolves.toEqual(plain);
  });

  it('opens a recovery envelope, a device record, an authorization key and a protected link key', async () => {
    await expect(v2.openRecoveryEnvelope(bytes(vectors.recoveryKey.key), i.keysetId, i.envelopeId, bytes(o.recoveryEnvelope))).resolves.toEqual(masterKey);
    await expect(v2.openAuthKey(masterKey, i.keysetId, authPublic, bytes(o.authKeyWrap))).resolves.toEqual(bytes(i.authPrivateKey));
    await expect(v2.openDeviceRecord(i.devicePassphrase, { keysetId: i.keysetId, recordId: i.recordId, inner: bytes(o.deviceInner) })).resolves.toEqual({
      masterKey,
      pin: { keysetId: i.keysetId, epoch: 1, stateHash: bytes(k.stateHash) },
    });
    const context = { capsuleId: i.capsuleId, recipientId: i.recipientId, kind: 1 as const, hint: i.hint };
    await expect(v2.openLinkPassphrase(i.generatedCode, context, bytes(o.linkPassphrase))).resolves.toEqual(capsuleKey);
  });

  it('encodes, tags and verifies the keyset state', async () => {
    const state = bytes(k.state);
    expect(state).toHaveLength(212);
    expect(hex(v2.encodeState(v2.decodeState(state)))).toBe(k.state);
    expect(hex(v2.stateHash(state))).toBe(k.stateHash);
    expect(hex(v2.tagState(masterKey, state))).toBe(k.tag);
    const verified = await v2.verifyKeyset(
      masterKey,
      { chain: [{ state, tag: bytes(k.tag) }], envelope: bytes(o.recoveryEnvelope), wrappedAuthKey: bytes(o.authKeyWrap) },
      null,
    );
    expect(verified.pin).toEqual({ keysetId: i.keysetId, epoch: 1, stateHash: bytes(k.stateHash) });
  });

  it('builds the same transition statement, and accepts signatures from Node and the other way round', () => {
    const statement = v2.transitionStatement({
      userId: i.userId,
      keysetId: i.keysetId,
      oldEpoch: 0,
      oldStateHash: new Uint8Array(32),
      newStateHash: bytes(k.stateHash),
      nonce: bytes(k.nonce),
    });
    expect(hex(statement)).toBe(k.statement);
    expect(v2.verifyBytes(authPublic, statement, bytes(k.signature))).toBe(true);
    const jwk = {
      kty: 'EC',
      crv: 'P-256',
      x: Buffer.from(authPublic.slice(1, 33)).toString('base64url'),
      y: Buffer.from(authPublic.slice(33)).toString('base64url'),
    };
    const mine = v2.signBytes(bytes(i.authPrivateKey), statement);
    expect(nodeVerify('sha256', statement, { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, mine)).toBe(true);
    // Deterministic (RFC 6979): no random number is involved in signing.
    expect(v2.signBytes(bytes(i.authPrivateKey), statement)).toEqual(mine);
  });

  it('reads and writes both link forms byte for byte', () => {
    expect(v2.standardFragment(capsuleKey, i.capsuleId, i.recipientId)).toBe(vectors.links.standard);
    const parsed = v2.parseLinkFragment(vectors.links.passphrase);
    expect(parsed).toMatchObject({ format: 'v2-passphrase', hint: i.hint, kind: 1, capsuleId: i.capsuleId, recipientId: i.recipientId });
    expect(v2.passphraseFragment(parsed as PassphraseLink)).toBe(vectors.links.passphrase);
  });
});
