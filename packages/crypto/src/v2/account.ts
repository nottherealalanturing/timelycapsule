/**
 * Account key operations shared by web, mobile and the tests. Everything here
 * runs on the user's device. Nothing returned in an `upload` object lets the
 * server open anything.
 */
import { generateMasterKey } from '../master-key';
import { bytesToUuid, concatBytes, equalBytes, Reader, u64 } from './bytes';
import { sha256 } from './hash';
import {
  decodeState,
  encodeState,
  generateAuthKeyPair,
  KeysetVerificationError,
  signBytes,
  stateHash,
  tagState,
  transitionStatement,
  verifyKeyset,
  type KeysetBundle,
  type KeysetPin,
  type KeysetState,
  type VerifiedKeyset,
} from './keyset';
import {
  openDeviceInner,
  openOwnerWrap,
  openRecoveryEnvelope,
  sealAuthKey,
  sealDeviceInner,
  sealRecoveryEnvelope,
} from './objects';
import { random32, randomUuid } from './random';
import { formatRecoveryKey, generateRecoveryKey, parseRecoveryKey } from './recovery-key';
import { DEVICE_PASSPHRASE_MIN_CODE_POINTS, newPassphraseProblem } from './text';

const ZERO32 = new Uint8Array(32);

export interface Challenge {
  userId: string;
  /** 32 server-random bytes, single use. */
  nonce: Uint8Array;
}

export interface KeysetUpload {
  envelope: Uint8Array;
  wrappedAuthKey: Uint8Array;
  state: Uint8Array;
  tag: Uint8Array;
  /** Over the transition statement, with the key that authorizes the change. */
  signature: Uint8Array;
}

function signTransition(privateKey: Uint8Array, challenge: Challenge, keysetId: string, previous: VerifiedKeyset | null, next: Uint8Array) {
  return signBytes(
    privateKey,
    transitionStatement({
      userId: challenge.userId,
      keysetId,
      oldEpoch: previous?.current.epoch ?? 0,
      oldStateHash: previous?.currentHash ?? ZERO32,
      newStateHash: stateHash(next),
      nonce: challenge.nonce,
    }),
  );
}

export interface NewKeyset {
  masterKey: Uint8Array;
  recoveryKey: Uint8Array;
  recoveryText: string;
  keysetId: string;
  upload: KeysetUpload;
}

/** A first keyset: at sign-up, or when an account that had no keys registers them. */
export async function createKeyset(challenge: Challenge): Promise<NewKeyset> {
  const masterKey = generateMasterKey();
  const recoveryKey = generateRecoveryKey();
  const keysetId = randomUuid();
  const envelopeId = randomUuid();
  const envelope = await sealRecoveryEnvelope(recoveryKey, keysetId, envelopeId, masterKey);
  const auth = generateAuthKeyPair();
  const wrappedAuthKey = await sealAuthKey(masterKey, keysetId, auth.publicKey, auth.privateKey);
  const state = encodeState({
    keysetId,
    epoch: 1,
    previousHash: ZERO32,
    publicKey: auth.publicKey,
    wrappedKeyHash: sha256(wrappedAuthKey),
    envelopeId,
    envelopeHash: sha256(envelope),
  });
  return {
    masterKey,
    recoveryKey,
    recoveryText: formatRecoveryKey(recoveryKey),
    keysetId,
    upload: {
      envelope,
      wrappedAuthKey,
      state,
      tag: tagState(masterKey, state),
      signature: signTransition(auth.privateKey, challenge, keysetId, null, state),
    },
  };
}

/**
 * A new device: the recovery key opens the envelope, and only then is anything
 * else the server sent believed.
 */
export async function openKeysetWithRecoveryKey(
  recoveryText: string,
  bundle: KeysetBundle,
  pin: KeysetPin | null = null,
): Promise<{ masterKey: Uint8Array; verified: VerifiedKeyset }> {
  const recoveryKey = parseRecoveryKey(recoveryText);
  const last = bundle.chain[bundle.chain.length - 1];
  if (!last) throw new KeysetVerificationError('malformed');
  let claimed: KeysetState;
  try {
    claimed = decodeState(last.state);
  } catch {
    throw new KeysetVerificationError('malformed');
  }
  let masterKey: Uint8Array;
  try {
    masterKey = await openRecoveryEnvelope(recoveryKey, claimed.keysetId, claimed.envelopeId, bundle.envelope);
  } catch {
    throw new WrongRecoveryKeyError();
  }
  return { masterKey, verified: await verifyKeyset(masterKey, bundle, pin) };
}

export class WrongRecoveryKeyError extends Error {
  constructor() {
    super('That recovery key does not open this account.');
    this.name = 'WrongRecoveryKeyError';
  }
}

export interface PendingChange {
  upload: KeysetUpload;
  /** Public-key replacement only: proof that the new private key works. */
  newKeySignature: Uint8Array | null;
}

async function nextState(
  masterKey: Uint8Array,
  previous: VerifiedKeyset,
  changes: Partial<Pick<KeysetState, 'publicKey' | 'wrappedKeyHash' | 'envelopeId' | 'envelopeHash'>>,
): Promise<{ state: Uint8Array; tag: Uint8Array }> {
  const state = encodeState({ ...previous.current, ...changes, epoch: previous.current.epoch + 1, previousHash: previous.currentHash });
  return { state, tag: tagState(masterKey, state) };
}

/** A new recovery key. The master key does not change, so copies of the old envelope still open with the old key. */
export async function buildRecoveryRotation(
  challenge: Challenge,
  masterKey: Uint8Array,
  previous: VerifiedKeyset,
  current: { wrappedAuthKey: Uint8Array },
): Promise<{ recoveryText: string; change: PendingChange }> {
  const recoveryKey = generateRecoveryKey();
  const envelopeId = randomUuid();
  const envelope = await sealRecoveryEnvelope(recoveryKey, previous.current.keysetId, envelopeId, masterKey);
  const { state, tag } = await nextState(masterKey, previous, { envelopeId, envelopeHash: sha256(envelope) });
  return {
    recoveryText: formatRecoveryKey(recoveryKey),
    change: {
      upload: {
        envelope,
        wrappedAuthKey: current.wrappedAuthKey,
        state,
        tag,
        signature: signTransition(previous.authPrivateKey, challenge, previous.current.keysetId, previous, state),
      },
      newKeySignature: null,
    },
  };
}

/** A new authorization key pair, authorized by the old one and proven by the new one. */
export async function buildAuthKeyReplacement(
  challenge: Challenge,
  masterKey: Uint8Array,
  previous: VerifiedKeyset,
  current: { envelope: Uint8Array },
): Promise<PendingChange> {
  const auth = generateAuthKeyPair();
  const wrappedAuthKey = await sealAuthKey(masterKey, previous.current.keysetId, auth.publicKey, auth.privateKey);
  const { state, tag } = await nextState(masterKey, previous, { publicKey: auth.publicKey, wrappedKeyHash: sha256(wrappedAuthKey) });
  return {
    upload: {
      envelope: current.envelope,
      wrappedAuthKey,
      state,
      tag,
      signature: signTransition(previous.authPrivateKey, challenge, previous.current.keysetId, previous, state),
    },
    newKeySignature: signTransition(auth.privateKey, challenge, previous.current.keysetId, previous, state),
  };
}

/**
 * Before committing a change: the pending data, as the server returns it, must
 * verify and (for a new recovery key) open with the key as the user re-typed it.
 */
export async function confirmPendingChange(
  masterKey: Uint8Array,
  previous: VerifiedKeyset,
  history: KeysetBundle['chain'],
  pending: KeysetBundle,
  retypedRecoveryText: string | null,
  existingOwnerWrap?: { capsuleId: string; blob: Uint8Array },
): Promise<VerifiedKeyset> {
  const bundle: KeysetBundle = { ...pending, chain: [...history, ...pending.chain] };
  const verified = await verifyKeyset(masterKey, bundle, previous.pin);
  if (verified.current.epoch !== previous.current.epoch + 1) throw new KeysetVerificationError('broken-chain');
  if (retypedRecoveryText !== null) {
    const opened = await openKeysetWithRecoveryKey(retypedRecoveryText, bundle, previous.pin);
    if (!equalBytes(opened.masterKey, masterKey)) throw new KeysetVerificationError('envelope-mismatch');
  }
  if (existingOwnerWrap) {
    await openOwnerWrap(masterKey, verified.current.keysetId, existingOwnerWrap.capsuleId, existingOwnerWrap.blob);
  }
  return verified;
}

// ── The copy of the master key kept on a device ───────────────────────────

export interface DeviceRecord {
  keysetId: string;
  recordId: string;
  /** Type 06, protected by the device passphrase: the master key and the pin (see `devicePayload`). */
  inner: Uint8Array;
}

/**
 * masterKey(32) || epoch(u64) || stateHash(32). The keyset ID is bound as
 * context. The pin shares the master key's encryption, so no part of the record
 * can be swapped or removed on its own. Restoring a whole earlier record is not
 * prevented: nothing on the device can detect that.
 */
const devicePayload = (masterKey: Uint8Array, pin: KeysetPin) => concatBytes(masterKey, u64(pin.epoch), pin.stateHash);

const sealRecord = async (passphrase: string, recordId: string, masterKey: Uint8Array, pin: KeysetPin): Promise<DeviceRecord> => ({
  keysetId: pin.keysetId,
  recordId,
  inner: await sealDeviceInner(passphrase, pin.keysetId, recordId, devicePayload(masterKey, pin)),
});

/** The length rule applies when the passphrase is chosen. It is not re-applied when an existing record is opened or moved. */
export async function createDeviceRecord(passphrase: string, masterKey: Uint8Array, pin: KeysetPin): Promise<DeviceRecord> {
  const problem = newPassphraseProblem(passphrase, DEVICE_PASSPHRASE_MIN_CODE_POINTS);
  if (problem) throw new Error(problem);
  return sealRecord(passphrase, randomUuid(), masterKey, pin);
}

export async function openDeviceRecord(passphrase: string, record: DeviceRecord): Promise<{ masterKey: Uint8Array; pin: KeysetPin }> {
  const reader = new Reader(await openDeviceInner(passphrase, record.keysetId, record.recordId, record.inner));
  const masterKey = reader.take(32);
  const pin = { keysetId: record.keysetId, epoch: reader.u64(), stateHash: reader.take(32) };
  reader.end();
  return { masterKey, pin };
}

/** Moving the pin rewrites the whole record, with a new salt, so it needs the passphrase. */
export async function withPin(record: DeviceRecord, passphrase: string, masterKey: Uint8Array, pin: KeysetPin): Promise<DeviceRecord> {
  if (pin.keysetId !== record.keysetId) throw new KeysetVerificationError('wrong-keyset');
  return sealRecord(passphrase, record.recordId, masterKey, pin);
}

export const newNonce = random32;
export { bytesToUuid };
