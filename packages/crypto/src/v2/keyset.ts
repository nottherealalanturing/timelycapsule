/**
 * Keyset state: the account's current key material, authenticated with the
 * master key. A client never trusts a public key or an envelope reference because
 * the server sent it; it trusts them only inside a state whose tag verifies under
 * the master key. The ECDSA signatures exist only so that
 * the server can refuse changes from someone who has account access alone.
 */
import { p256 } from '@noble/curves/nist.js';
import { bytesToUuid, concatBytes, equalBytes, Reader, u64, utf8, uuidToBytes } from './bytes';
import { hmacSha256, sha256 } from './hash';
import { masterSubkey, openAuthKey } from './objects';
import { random32 } from './random';

const STATE_MAGIC = concatBytes(utf8('tc.ksr.v1'), new Uint8Array([0]));
export const STATE_LENGTH = STATE_MAGIC.length + 16 + 8 + 32 + 1 + 65 + 32 + 16 + 32;
export const ALG_ECDSA_P256_SHA256 = 1;

export interface KeysetState {
  keysetId: string;
  epoch: number;
  previousHash: Uint8Array;
  publicKey: Uint8Array;
  wrappedKeyHash: Uint8Array;
  envelopeId: string;
  envelopeHash: Uint8Array;
}

export function encodeState(s: KeysetState): Uint8Array {
  if (s.publicKey.length !== 65 || s.publicKey[0] !== 4) throw new Error('Public key must be an uncompressed P-256 point');
  for (const hash of [s.previousHash, s.wrappedKeyHash, s.envelopeHash]) {
    if (hash.length !== 32) throw new Error('Hash must be 32 bytes');
  }
  return concatBytes(
    STATE_MAGIC,
    uuidToBytes(s.keysetId),
    u64(s.epoch),
    s.previousHash,
    new Uint8Array([ALG_ECDSA_P256_SHA256]),
    s.publicKey,
    s.wrappedKeyHash,
    uuidToBytes(s.envelopeId),
    s.envelopeHash,
  );
}

export function decodeState(bytes: Uint8Array): KeysetState {
  if (bytes.length !== STATE_LENGTH) throw new Error('Keyset state has the wrong length');
  const r = new Reader(bytes);
  if (!equalBytes(r.take(STATE_MAGIC.length), STATE_MAGIC)) throw new Error('Not a keyset state');
  const keysetId = bytesToUuid(r.take(16));
  const epoch = r.u64();
  const previousHash = r.take(32);
  if (r.u8() !== ALG_ECDSA_P256_SHA256) throw new Error('Unknown signature algorithm');
  const publicKey = r.take(65);
  const wrappedKeyHash = r.take(32);
  const envelopeId = bytesToUuid(r.take(16));
  const envelopeHash = r.take(32);
  r.end();
  if (epoch < 1) throw new Error('Keyset epoch starts at 1');
  return { keysetId, epoch, previousHash, publicKey, wrappedKeyHash, envelopeId, envelopeHash };
}

export const stateHash = (stateBytes: Uint8Array): Uint8Array => sha256(stateBytes);
export const tagState = (masterKey: Uint8Array, stateBytes: Uint8Array): Uint8Array =>
  hmacSha256(masterSubkey(masterKey, 'keyset-state'), stateBytes);

export function generateAuthKeyPair(): { privateKey: Uint8Array; publicKey: Uint8Array } {
  // Candidates come from the platform generator; out-of-range scalars are discarded.
  for (;;) {
    const candidate = random32();
    if (p256.utils.isValidSecretKey(candidate)) return { privateKey: candidate, publicKey: p256.getPublicKey(candidate, false) };
  }
}

export const signBytes = (privateKey: Uint8Array, message: Uint8Array): Uint8Array => p256.sign(message, privateKey);
/** Either form of `s` is accepted: nothing relies on a signature being unique. */
export function verifyBytes(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    return signature.length === 64 && p256.verify(signature, message, publicKey, { lowS: false });
  } catch {
    return false;
  }
}

export interface Transition {
  userId: string;
  keysetId: string;
  /** 0 with a zero hash for registration. */
  oldEpoch: number;
  oldStateHash: Uint8Array;
  newStateHash: Uint8Array;
  nonce: Uint8Array;
}

export function transitionStatement(t: Transition): Uint8Array {
  if (t.nonce.length !== 32 || t.oldStateHash.length !== 32 || t.newStateHash.length !== 32) throw new Error('Bad transition');
  return concatBytes(
    utf8('tc.keyset-transition.v1'),
    new Uint8Array([0]),
    uuidToBytes(t.userId),
    uuidToBytes(t.keysetId),
    u64(t.oldEpoch),
    t.oldStateHash,
    t.newStateHash,
    t.nonce,
  );
}

export interface SignedState {
  state: Uint8Array;
  tag: Uint8Array;
}

/** What the server returns for an account's keys. Every field is untrusted until `verifyKeyset` passes. */
export interface KeysetBundle {
  /** The current state, preceded by any states the client asked for since its pin, oldest first. */
  chain: SignedState[];
  envelope: Uint8Array;
  wrappedAuthKey: Uint8Array;
}

export interface KeysetPin {
  keysetId: string;
  epoch: number;
  stateHash: Uint8Array;
}

export type KeysetFailure =
  | 'malformed'
  | 'bad-tag'
  | 'rollback'
  | 'fork'
  | 'broken-chain'
  | 'wrong-keyset'
  | 'envelope-mismatch'
  | 'auth-key-mismatch';

export class KeysetVerificationError extends Error {
  constructor(readonly reason: KeysetFailure) {
    super(`The server sent account key data that does not verify (${reason}).`);
    this.name = 'KeysetVerificationError';
  }
}

export interface VerifiedKeyset {
  current: KeysetState;
  currentBytes: Uint8Array;
  currentHash: Uint8Array;
  pin: KeysetPin;
  authPrivateKey: Uint8Array;
}

const fail = (reason: KeysetFailure): never => {
  throw new KeysetVerificationError(reason);
};

function authenticate(masterKey: Uint8Array, entry: SignedState): KeysetState {
  if (!equalBytes(tagState(masterKey, entry.state), entry.tag)) fail('bad-tag');
  let state: KeysetState;
  try {
    state = decodeState(entry.state);
  } catch {
    return fail('malformed');
  }
  // The first state has nothing before it.
  if (state.epoch === 1 && state.previousHash.some((byte) => byte !== 0)) fail('broken-chain');
  return state;
}

/**
 * Run whenever the master key is available, before any key operation. Fails closed: the caller stores nothing and changes nothing on error.
 */
export async function verifyKeyset(masterKey: Uint8Array, bundle: KeysetBundle, pin: KeysetPin | null): Promise<VerifiedKeyset> {
  if (!bundle.chain.length) fail('malformed');
  const currentEntry = bundle.chain[bundle.chain.length - 1]!;
  const current = authenticate(masterKey, currentEntry);
  const currentHash = stateHash(currentEntry.state);

  if (pin) {
    if (current.keysetId !== pin.keysetId) fail('wrong-keyset');
    if (current.epoch < pin.epoch) fail('rollback');
    if (current.epoch === pin.epoch) {
      if (!equalBytes(currentHash, pin.stateHash)) fail('fork');
    } else {
      // Every state from the pinned one to the current one, each authentic and linked to the one before.
      const start = bundle.chain.findIndex((e) => equalBytes(stateHash(e.state), pin.stateHash));
      if (start < 0) fail('broken-chain');
      let previous = authenticate(masterKey, bundle.chain[start]!);
      let previousHash = pin.stateHash;
      if (previous.epoch !== pin.epoch) fail('broken-chain');
      for (const entry of bundle.chain.slice(start + 1)) {
        const next = authenticate(masterKey, entry);
        if (next.keysetId !== pin.keysetId || next.epoch !== previous.epoch + 1 || !equalBytes(next.previousHash, previousHash)) {
          fail('broken-chain');
        }
        previous = next;
        previousHash = stateHash(entry.state);
      }
      if (previous.epoch !== current.epoch) fail('broken-chain');
    }
  }

  if (!equalBytes(sha256(bundle.envelope), current.envelopeHash)) fail('envelope-mismatch');
  if (!equalBytes(sha256(bundle.wrappedAuthKey), current.wrappedKeyHash)) fail('auth-key-mismatch');

  let authPrivateKey: Uint8Array;
  try {
    authPrivateKey = await openAuthKey(masterKey, current.keysetId, current.publicKey, bundle.wrappedAuthKey);
  } catch {
    return fail('auth-key-mismatch');
  }
  const challenge = random32();
  if (!verifyBytes(current.publicKey, challenge, signBytes(authPrivateKey, challenge))) fail('auth-key-mismatch');

  return {
    current,
    currentBytes: currentEntry.state,
    currentHash,
    pin: { keysetId: current.keysetId, epoch: current.epoch, stateHash: currentHash },
    authPrivateKey,
  };
}
