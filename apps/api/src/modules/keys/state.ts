/**
 * The server's own reading of a keyset state (packages/crypto/V2.md). The API does not use
 * the clients' cryptography package and cannot check the master-key tag. It checks the
 * structure, the hashes of what it stores, and the signatures that authorize a change.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import type { KeysetUploadWire } from '@tc/contracts';

const MAGIC = Buffer.from('tc.ksr.v1\0', 'binary');
/** magic 10 · keysetId 16 · epoch 8 · previous 32 · alg 1 · public key 65 · wrapped-key hash 32 · envelopeId 16 · envelope hash 32 */
export const STATE_LENGTH = 212;
export const ENVELOPE_LENGTH = 81;
const TAG_LENGTH = 32;
export const ZERO_HASH = Buffer.alloc(32);

export const sha256 = (data: Buffer): Buffer => createHash('sha256').update(data).digest();

const uuid = (b: Buffer) => b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const uuidBytes = (s: string) => Buffer.from(s.replace(/-/g, ''), 'hex');

export interface ParsedState {
  keysetId: string;
  epoch: number;
  previousHash: Buffer;
  publicKey: Buffer;
  wrappedKeyHash: Buffer;
  envelopeId: string;
  envelopeHash: Buffer;
}

export function parseState(state: Buffer): ParsedState | null {
  if (state.length !== STATE_LENGTH || !state.subarray(0, 10).equals(MAGIC) || state[66] !== 1) return null;
  const epoch = state.readBigUInt64BE(26);
  if (epoch < 1n || epoch > 2_147_483_647n) return null;
  return {
    keysetId: uuid(state.subarray(10, 26)),
    epoch: Number(epoch),
    previousHash: state.subarray(34, 66),
    publicKey: state.subarray(67, 132),
    wrappedKeyHash: state.subarray(132, 164),
    envelopeId: uuid(state.subarray(164, 180)),
    envelopeHash: state.subarray(180, 212),
  };
}

export function transitionStatement(input: {
  userId: string;
  keysetId: string;
  oldEpoch: number;
  oldStateHash: Buffer;
  newStateHash: Buffer;
  nonce: Buffer;
}): Buffer {
  const epoch = Buffer.alloc(8);
  epoch.writeBigUInt64BE(BigInt(input.oldEpoch));
  return Buffer.concat([
    Buffer.from('tc.keyset-transition.v1\0', 'binary'),
    uuidBytes(input.userId),
    uuidBytes(input.keysetId),
    epoch,
    input.oldStateHash,
    input.newStateHash,
    input.nonce,
  ]);
}

/** False for a point not on the curve as well as for a bad signature. */
export function verifySignature(publicKey: Buffer, message: Buffer, signature: Buffer): boolean {
  if (publicKey.length !== 65 || publicKey[0] !== 4 || signature.length !== 64) return false;
  try {
    const key = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: publicKey.subarray(1, 33).toString('base64url'),
        y: publicKey.subarray(33).toString('base64url'),
      },
      format: 'jwk',
    });
    return verify('sha256', message, { key, dsaEncoding: 'ieee-p1363' }, signature);
  } catch {
    return false;
  }
}

export interface Upload {
  envelope: Buffer;
  wrappedAuthKey: Buffer;
  state: Buffer;
  tag: Buffer;
}

export const decodeUpload = (wire: KeysetUploadWire): Upload => ({
  envelope: Buffer.from(wire.envelope, 'base64url'),
  wrappedAuthKey: Buffer.from(wire.wrappedAuthKey, 'base64url'),
  state: Buffer.from(wire.state, 'base64url'),
  tag: Buffer.from(wire.tag, 'base64url'),
});

export const encodeUpload = (u: Upload): KeysetUploadWire => ({
  envelope: u.envelope.toString('base64url'),
  wrappedAuthKey: u.wrappedAuthKey.toString('base64url'),
  state: u.state.toString('base64url'),
  tag: u.tag.toString('base64url'),
});

/** The state must describe exactly the objects uploaded with it. */
export function parseConsistentUpload(u: Upload): ParsedState | null {
  const state = parseState(u.state);
  if (!state || u.tag.length !== TAG_LENGTH) return null;
  // A recovery envelope: header "TC", version 2, type 5, profile 2, then salt, IV and 48 bytes.
  if (u.envelope.length !== ENVELOPE_LENGTH || !u.envelope.subarray(0, 5).equals(Buffer.from([0x54, 0x43, 2, 5, 2]))) return null;
  if (!sha256(u.envelope).equals(state.envelopeHash) || !sha256(u.wrappedAuthKey).equals(state.wrappedKeyHash)) return null;
  return state;
}
