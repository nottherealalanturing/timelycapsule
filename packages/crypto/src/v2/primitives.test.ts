import { createPublicKey, verify as nodeVerify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { decryptBytes, encryptBytes } from '../aes';
import { decryptBytes as nativeDecrypt, encryptBytes as nativeEncrypt } from '../aes.native';
import * as api from './index';
import * as objects from './objects';
import * as links from './links';

// The package's public surface, plus the internal functions these tests exercise directly.
const v2 = { ...api, ...objects, ...links };

vi.setConfig({ testTimeout: 60_000 });

const text = (s: string) => new TextEncoder().encode(s);
const key = () => crypto.getRandomValues(new Uint8Array(32));
const id = () => v2.randomUuid();

describe('interoperability on this host', () => {
  it('AES-GCM with additional data: each library opens what the other made', async () => {
    const k = key();
    const aad = text('context');
    const a = await encryptBytes(k, text('from web'), aad);
    expect(new TextDecoder().decode(await nativeDecrypt(k, a.iv, a.ciphertext, aad))).toBe('from web');
    const b = await nativeEncrypt(k, text('from mobile'), aad);
    expect(new TextDecoder().decode(await decryptBytes(k, b.iv, b.ciphertext, aad))).toBe('from mobile');
    await expect(decryptBytes(k, b.iv, b.ciphertext, text('other'))).rejects.toThrow();
  });
  it('signatures verify in Node and in WebCrypto', async () => {
    const pair = v2.generateAuthKeyPair();
    const message = key();
    const signature = v2.signBytes(pair.privateKey, message);
    const jwk = {
      kty: 'EC', crv: 'P-256',
      x: Buffer.from(pair.publicKey.slice(1, 33)).toString('base64url'),
      y: Buffer.from(pair.publicKey.slice(33)).toString('base64url'),
    };
    expect(nodeVerify('sha256', message, { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, signature)).toBe(true);
    const imported = await crypto.subtle.importKey('raw', pair.publicKey as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, imported, signature as BufferSource, message as BufferSource)).toBe(true);
    const priv = await crypto.subtle.importKey('jwk', { ...jwk, d: Buffer.from(pair.privateKey).toString('base64url') }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const webSignature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, message as BufferSource));
    expect(v2.verifyBytes(pair.publicKey, message, webSignature)).toBe(true);
  });
});

describe('passphrase text rules', () => {
  it('refuses short, control, private-use and lone-surrogate input when setting', () => {
    expect(v2.newPassphraseProblem('too short', 10)).toMatch(/at least 10/);
    expect(v2.newPassphraseProblem('bell\u0007 in the middle', 10)).not.toBeNull();
    expect(v2.newPassphraseProblem('private \ue000 use area', 10)).not.toBeNull();
    expect(v2.newPassphraseProblem('plane16 \u{100000} char', 10)).not.toBeNull();
    expect(v2.newPassphraseProblem('lone \ud800 surrogate', 10)).not.toBeNull();
    expect(v2.newPassphraseProblem('  a perfectly fine passphrase  ', 10)).toBeNull();
    expect(() => v2.passphraseBytes('   ')).toThrow();
    expect(v2.newPassphraseProblem('x'.repeat(1025), 10)).not.toBeNull();
  });
  it('reads a generated code however it is typed', () => {
    const code = v2.generateLinkPassphrase();
    expect(code.replace(/-/g, '')).toHaveLength(13);
    expect(v2.canonicalLinkPassphrase(code.toLowerCase().replace(/-/g, ' '), 1)).toBe(code.replace(/-/g, ''));
    expect(new Set(Array.from({ length: 200 }, () => v2.generateLinkPassphrase())).size).toBe(200);
  });
});

describe('passphrases that are easy to guess', () => {
  it.each(['aaaaaaaaaaaaaa', 'abababababababab', 'abcabcabcabcabc', '12345678901234', 'abcdefghijklmn', 'nmlkjihgfedcba', 'qwertyuiopasdfgh', 'password123456', 'Password!Password!', 'timelycapsule2026', 'aaaaaaabbbbbbbbccc', '1111222233334444'])(
    'refuses %s',
    (phrase) => {
      expect(v2.newPassphraseProblem(phrase, 10)).toMatch(/too easy/);
    },
  );
  it.each(['correct horse battery staple', 'my device passphrase', 'a long enough passphrase', 'la plage où nous étions', 'жили у бабуси два гуся', '我们在海边的那个夏天很开心', 'Tr0ub4dor&3xylophone'])('accepts %s', (phrase) => {
    expect(v2.newPassphraseProblem(phrase, 10)).toBeNull();
  });
  it('is applied when a device or link passphrase is set', async () => {
    await expect(v2.createDeviceRecord('aaaaaaaaaaaaaa', key(), { keysetId: id(), epoch: 1, stateHash: key() })).rejects.toThrow(/too easy/);
    await expect(v2.sealLinkPassphrase('aaaaaaaaaaaaaa', { capsuleId: id(), recipientId: id(), kind: 2, hint: '' }, key())).rejects.toThrow(/too easy/);
  });
});

describe('recovery key text', () => {
  it('round-trips and tolerates grouping, case and look-alike letters', () => {
    const rk = v2.generateRecoveryKey();
    const formatted = v2.formatRecoveryKey(rk);
    expect(formatted.replace(/-/g, '')).toHaveLength(28);
    expect(v2.parseRecoveryKey(formatted.toLowerCase().replace(/-/g, ' '))).toEqual(rk);
    expect(v2.parseRecoveryKey(formatted.replace(/0/g, 'o').replace(/1/g, 'l'))).toEqual(rk);
  });
  it('reports bad characters and lengths, and catches single-character mistakes', () => {
    const formatted = v2.formatRecoveryKey(v2.generateRecoveryKey()).replace(/-/g, '');
    expect(() => v2.parseRecoveryKey(formatted.slice(0, 26))).toThrow(/28 characters/);
    expect(() => v2.parseRecoveryKey(`${formatted.slice(0, 27)}U`)).toThrow(/never uses/);
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    let accepted = 0;
    let tried = 0;
    for (let i = 0; i < 28; i += 1) {
      for (const c of alphabet) {
        if (c === formatted[i]) continue;
        tried += 1;
        try {
          v2.parseRecoveryKey(formatted.slice(0, i) + c + formatted.slice(i + 1));
          accepted += 1;
        } catch {
          /* reported */
        }
      }
    }
    // Two check characters catch almost all single mistakes, not necessarily every one.
    expect(accepted / tried).toBeLessThan(0.01);
  });
});

describe('substitution matrix: nothing opens outside its own context', () => {
  const ck = key();
  const [capsuleA, capsuleB, mediaA, mediaB, threadA, threadB, msg, keyset, keyset2] = Array.from({ length: 9 }, id) as string[];
  const plain = text('secret');
  const reply = { capsuleId: capsuleA!, recipientId: threadA!, author: 'recipient' as const, messageId: msg! };

  it('letter, attachment and reply', async () => {
    const content = await v2.sealContent(ck, capsuleA!, plain);
    const media = await v2.sealMedia(ck, capsuleA!, mediaA!, plain);
    const answer = await v2.sealReply(ck, reply, plain);
    await expect(v2.openContent(ck, capsuleA!, content)).resolves.toEqual(plain);
    await expect(v2.openContent(ck, capsuleB!, content)).rejects.toThrow();
    await expect(v2.openMedia(ck, capsuleA!, mediaB!, media)).rejects.toThrow();
    await expect(v2.openMedia(ck, capsuleB!, mediaA!, media)).rejects.toThrow();
    await expect(v2.openContent(ck, capsuleA!, media)).rejects.toThrow();
    await expect(v2.openMedia(ck, capsuleA!, mediaA!, content)).rejects.toThrow();
    for (const change of [{ capsuleId: capsuleB! }, { recipientId: threadB! }, { author: 'owner' as const }, { messageId: id() }]) {
      await expect(v2.openReply(ck, { ...reply, ...change }, answer)).rejects.toThrow();
    }
    await expect(v2.openReply(ck, reply, answer)).resolves.toEqual(plain);
  });

  it('owner wrap, recovery envelope and draft', async () => {
    const mk = key();
    const rk = v2.generateRecoveryKey();
    const wrap = await v2.sealOwnerWrap(mk, keyset!, capsuleA!, ck);
    await expect(v2.openOwnerWrap(mk, keyset!, capsuleB!, wrap)).rejects.toThrow();
    await expect(v2.openOwnerWrap(mk, keyset2!, capsuleA!, wrap)).rejects.toThrow();
    await expect(v2.openOwnerWrap(key(), keyset!, capsuleA!, wrap)).rejects.toThrow();
    const envelope = await v2.sealRecoveryEnvelope(rk, keyset!, mediaA!, mk);
    await expect(v2.openRecoveryEnvelope(rk, keyset!, mediaB!, envelope)).rejects.toThrow();
    await expect(v2.openRecoveryEnvelope(v2.generateRecoveryKey(), keyset!, mediaA!, envelope)).rejects.toThrow();
    const draft = await v2.sealLocalDraft(mk, keyset!, capsuleA!, plain);
    await expect(v2.openLocalDraft(mk, keyset!, capsuleB!, draft)).rejects.toThrow();
  });

  it('every header, salt, IV and ciphertext byte is authenticated, and the profile cannot be swapped', async () => {
    const blob = await v2.sealContent(ck, capsuleA!, plain);
    for (let i = 0; i < blob.length; i += 1) {
      const altered = blob.slice();
      altered[i]! ^= 1;
      await expect(v2.openContent(ck, capsuleA!, altered)).rejects.toThrow();
    }
    await expect(v2.openContent(ck, capsuleA!, blob.slice(0, -1))).rejects.toThrow();
    const legacyShaped = (await encryptBytes(ck, plain)).ciphertext;
    await expect(v2.openContent(ck, capsuleA!, legacyShaped)).rejects.toThrow();
  });

  it('link passphrase: bound to capsule, recipient, kind and hint', async () => {
    const context = { capsuleId: capsuleA!, recipientId: threadA!, kind: 1 as const, hint: 'the place we met' };
    const protectedKey = await v2.sealLinkPassphrase('ABCD-EFGH-JKMN-P', context, ck);
    expect(protectedKey).toHaveLength(81);
    await expect(v2.openLinkPassphrase('abcd efgh jkmn p', context, protectedKey)).resolves.toEqual(ck);
    for (const change of [{ capsuleId: capsuleB! }, { recipientId: threadB! }, { kind: 2 as const }, { hint: 'other' }]) {
      await expect(v2.openLinkPassphrase('ABCD-EFGH-JKMN-P', { ...context, ...change }, protectedKey)).rejects.toThrow();
    }
    await expect(v2.openLinkPassphrase('WRONG-CODE-HERE-X', context, protectedKey)).rejects.toThrow();
  });
});

describe('nonces and salts', () => {
  it('never repeats an IV across many encryptions of the same thing under one key', async () => {
    const ck = key();
    const capsule = id();
    const ivs = new Set<string>();
    for (let i = 0; i < 2000; i += 1) ivs.add((await v2.sealContent(ck, capsule, text('same'))).slice(5, 17).join());
    expect(ivs.size).toBe(2000);
  });
  it('uses a new salt and IV for every passphrase-protected object', async () => {
    const context = { capsuleId: id(), recipientId: id(), kind: 2 as const, hint: '' };
    const ck = key();
    const a = await v2.sealLinkPassphrase('a long enough passphrase', context, ck);
    const b = await v2.sealLinkPassphrase('a long enough passphrase', context, ck);
    expect(a.slice(5, 21)).not.toEqual(b.slice(5, 21));
    expect(a.slice(21, 33)).not.toEqual(b.slice(21, 33));
  });
});

describe('link passphrase strength is enforced by the library', () => {
  const context = { capsuleId: '00000000-0000-4000-8000-000000000001', recipientId: '00000000-0000-4000-8000-000000000002', hint: '' };
  it.each([
    ['a short chosen phrase', 'short phrase', 2 as const],
    ['a chosen phrase with a control character', 'fourteen chars\u0007 and more', 2 as const],
    ['a generated code that is too short', 'ABCD-EFGH', 1 as const],
    ['an ordinary password passed off as generated', 'password123', 1 as const],
  ])('refuses %s', async (_name, passphrase, kind) => {
    await expect(v2.sealLinkPassphrase(passphrase, { ...context, kind }, key())).rejects.toThrow();
  });
  it('refuses a key of the wrong size', async () => {
    await expect(v2.sealLinkPassphrase(v2.generateLinkPassphrase(), { ...context, kind: 1 }, new Uint8Array(16))).rejects.toThrow();
    expect(() => v2.standardFragment(new Uint8Array(16), context.capsuleId, context.recipientId)).toThrow();
  });
  it('accepts a generated code typed in full width with long dashes', () => {
    expect(v2.canonicalLinkPassphrase('\uff41\uff42\uff43\uff44\u2013efgh\u2014jkmn p', 1)).toBe('ABCDEFGHJKMNP');
  });
});
