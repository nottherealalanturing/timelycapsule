/**
 * Writes test-vectors/v2.json.
 *
 * This file deliberately does NOT use the library. It builds every object from
 * the description in V2.md with Node's own crypto (and hash-wasm for Argon2id),
 * so a passing vector test means the document and the code agree.
 *
 * Node's ECDSA signatures are randomised, so `keyset.signature` differs on each run; everything else is
 * fixed. The library's own signatures are deterministic.
 *
 * Run only for a deliberate format change: node scripts/generate-v2-test-vectors.mjs
 */
import { createCipheriv, createECDH, createHash, createHmac, createPrivateKey, hkdfSync, sign } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { argon2id } from 'hash-wasm';

const utf8 = (s) => Buffer.from(s, 'utf8');
const cat = (...parts) => Buffer.concat(parts.map((p) => Buffer.from(p)));
const fill = (byte, n) => Buffer.alloc(n, byte);
const hex = (b) => Buffer.from(b).toString('hex');
const b64u = (b) => Buffer.from(b).toString('base64url');
const sha = (b) => createHash('sha256').update(b).digest();
const hmac = (k, b) => createHmac('sha256', k).update(b).digest();
const hkdf = (ikm, info, salt = Buffer.alloc(0)) => Buffer.from(hkdfSync('sha256', ikm, salt, info, 32));
const u16 = (n) => Buffer.from([n >> 8, n & 0xff]);
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
};
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = (u) => Buffer.from(u.replace(/-/g, ''), 'hex');
const kdf = async (password, salt) =>
  Buffer.from(await argon2id({ password, salt, parallelism: 1, iterations: 3, memorySize: 65536, hashLength: 32, outputType: 'binary' }));

function seal(type, profile, key, fields, plaintext, iv, salt = Buffer.alloc(0)) {
  const header = cat([0x54, 0x43, 0x02, type, profile], salt);
  const aad = cat(utf8('tc.aad.v2'), [0], header, ...fields.flatMap((f) => [u16(f.length), f]));
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  return cat(header, iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag());
}

// ── Passphrase text ───────────────────────────────────────────────────────
const SPACES = /[\u0020\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
const normalize = (s) => s.replace(SPACES, ' ').normalize('NFKC').replace(/^ +| +$/g, '');
const salt = fill(0x5a, 16);
const text = [];
for (const [name, input] of [
  ['ascii', 'correct horse battery staple'],
  ['composed', 'caf\u00e9 society passphrase'],
  ['decomposed', 'cafe\u0301 society passphrase'],
  ['fullWidth', '\uff30\uff41\uff53\uff53\uff57\uff4f\uff52\uff44 \uff11\uff12\uff13\uff14'],
  ['noBreakAndIdeographicSpace', '\u00a0two\u3000wide spaces here '],
  ['emoji', 'tide \u{1f30a} lantern \u{1f3ee} compass'],
  ['compatibilityLigature', '\ufb01ne print \u2160\u2161\u2162 once'],
]) {
  const bytes = utf8(normalize(input));
  text.push({ name, input, normalized: normalize(input), utf8: hex(bytes), argon2id: hex(await kdf(bytes, salt)) });
}

// ── Recovery key text ─────────────────────────────────────────────────────
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function formatRecoveryKey(key) {
  const bits = [...key].map((b) => b.toString(2).padStart(8, '0')).join('').padEnd(130, '0');
  const data = bits.match(/.{5}/g).map((c) => ALPHABET[parseInt(c, 2)]).join('');
  const d = sha(cat(utf8('tc.rk-check.v1'), [0], key));
  const value = (d[0] << 2) | (d[1] >> 6);
  return (data + ALPHABET[value >> 5] + ALPHABET[value & 31]).match(/.{1,4}/g).join('-');
}

// ── Keys, identifiers ─────────────────────────────────────────────────────
const capsuleKey = fill(0x11, 32);
const masterKey = fill(0x22, 32);
const recoveryKey = fill(0xa7, 16);
const authPrivate = fill(0x33, 32);
const ecdh = createECDH('prime256v1');
ecdh.setPrivateKey(authPrivate);
const authPublic = ecdh.getPublicKey(); // uncompressed, 65 bytes
const [userId, keysetId, capsuleId, recipientId, mediaId, messageId, envelopeId, recordId] = [1, 2, 3, 4, 5, 6, 7, 8].map(uuid);
const iv = (n) => fill(n, 12);
const sub = (key, use) => hkdf(key, `tc/v2/${use}`);
const plain = utf8('vector plaintext');

// ── Objects ───────────────────────────────────────────────────────────────
const envelopeSalt = fill(0x44, 16);
const envelope = seal(0x05, 0x02, hkdf(recoveryKey, 'tc/v2/recovery', envelopeSalt), [id(keysetId), id(envelopeId)], masterKey, iv(5), envelopeSalt);
const wrappedAuthKey = seal(0x08, 0x00, sub(masterKey, 'auth-key-wrap'), [id(keysetId), sha(authPublic)], authPrivate, iv(8));

const state = cat(utf8('tc.ksr.v1'), [0], id(keysetId), u64(1), fill(0, 32), [1], authPublic, sha(wrappedAuthKey), id(envelopeId), sha(envelope));
const tag = hmac(sub(masterKey, 'keyset-state'), state);

const nonce = fill(0x55, 32);
const statement = cat(utf8('tc.keyset-transition.v1'), [0], id(userId), id(keysetId), u64(0), fill(0, 32), sha(state), nonce);
const jwk = { kty: 'EC', crv: 'P-256', d: b64u(authPrivate), x: b64u(authPublic.subarray(1, 33)), y: b64u(authPublic.subarray(33)) };
const signature = sign('sha256', statement, { key: createPrivateKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });

const devicePassphrase = 'vector device passphrase';
const deviceSalt = fill(0x66, 16);
const deviceInner = seal(
  0x06, 0x01, await kdf(utf8(devicePassphrase), deviceSalt), [id(keysetId), id(recordId)],
  cat(masterKey, u64(1), sha(state)), iv(6), deviceSalt,
);

const hint = 'caf\u00e9';
const linkSalt = fill(0x77, 16);
const generatedCode = 'ABCD-EFGH-JKMN-P';
const linkProtectedKey = seal(
  0x09, 0x01, await kdf(utf8('ABCDEFGHJKMNP'), linkSalt),
  [id(capsuleId), id(recipientId), Buffer.from([1]), sha(utf8(hint.normalize('NFC')))], capsuleKey, iv(9), linkSalt,
);

const out = {
  kdfProfile: 'tc-kdf-1',
  textProfile: 'tc-text-1',
  salt: hex(salt),
  text,
  hkdf: { ikm: hex(capsuleKey), info: 'tc/v2/content', okm: hex(hkdf(capsuleKey, 'tc/v2/content')) },
  recoveryKey: { key: hex(recoveryKey), formatted: formatRecoveryKey(recoveryKey) },
  inputs: {
    plaintext: hex(plain), capsuleKey: hex(capsuleKey), masterKey: hex(masterKey), authPrivateKey: hex(authPrivate), authPublicKey: hex(authPublic),
    userId, keysetId, capsuleId, recipientId, mediaId, messageId, envelopeId, recordId,
    devicePassphrase, generatedCode, hint,
  },
  objects: {
    content: hex(seal(0x01, 0x00, sub(capsuleKey, 'content'), [id(capsuleId)], plain, iv(1))),
    media: hex(seal(0x02, 0x00, sub(capsuleKey, 'media'), [id(capsuleId), id(mediaId)], plain, iv(2))),
    reply: hex(seal(0x03, 0x00, sub(capsuleKey, 'reply'), [id(capsuleId), id(recipientId), Buffer.from([2]), id(messageId)], plain, iv(3))),
    ownerWrap: hex(seal(0x04, 0x00, sub(masterKey, 'owner-wrap'), [id(keysetId), id(capsuleId)], capsuleKey, iv(4))),
    recoveryEnvelope: hex(envelope),
    deviceInner: hex(deviceInner),
    authKeyWrap: hex(wrappedAuthKey),
    linkPassphrase: hex(linkProtectedKey),
    localDraft: hex(seal(0x0a, 0x00, sub(masterKey, 'local-draft'), [id(keysetId), id(capsuleId)], plain, iv(10))),
  },
  keyset: { state: hex(state), stateHash: hex(sha(state)), tag: hex(tag), nonce: hex(nonce), statement: hex(statement), signature: hex(signature) },
  links: {
    standard: `k2=${b64u(capsuleKey)}&c=${b64u(id(capsuleId))}&r=${b64u(id(recipientId))}`,
    passphrase: `p2=${b64u(linkProtectedKey)}&t=1&c=${b64u(id(capsuleId))}&r=${b64u(id(recipientId))}&h=${b64u(utf8(hint))}`,
  },
};
writeFileSync(new URL('../test-vectors/v2.json', import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log('wrote test-vectors/v2.json');
