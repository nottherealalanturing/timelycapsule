/**
 * Copied from apps/web/src/lib/v2/account-keys.ts so the app and website run the same key flows. Keep them in step.
 *
 * The account key flows of the new format: first setup, unlocking on this device, opening on a new device with the
 * recovery key, and changing keys. The server only ever receives ciphertext, public keys and signatures.
 */
import type { KeysetBundleWire, KeysetUploadWire } from '@tc/contracts';
import {
  buildAuthKeyReplacement,
  buildRecoveryRotation,
  bundleFromWire,
  confirmPendingChange,
  createDeviceRecord,
  createKeyset,
  openDeviceRecord,
  openKeysetWithRecoveryKey,
  toUnlockedKeys,
  verifyKeyset,
  withPin,
  KeysetVerificationError,
  type KeysetBundle,
  type KeysetUpload,
  type NewKeyset,
  type PendingChange,
  type UnlockedKeys,
} from '@tc/crypto/v2';
import { toBase64Url, fromBase64Url } from '@tc/crypto';
import type { DeviceStore } from './device-store';

export interface Reauth {
  password?: string;
  googleIdToken?: string;
}

export interface KeysApi {
  /** `sinceEpoch`: also return the states after that one, so a device that was away can follow the chain. */
  get(sinceEpoch?: number): Promise<KeysetBundleWire | null>;
  nonce(purpose: 'register' | 'change'): Promise<{ userId: string; nonce: string }>;
  register(upload: KeysetUploadWire, signature: string): Promise<KeysetBundleWire>;
  emailCode(): Promise<void>;
  stage(upload: KeysetUploadWire, reauth: { password: string } | { googleIdToken: string }, emailCode: string): Promise<void>;
  pending(): Promise<KeysetUploadWire | null>;
  cancel(): Promise<void>;
  commit(signature: string, newKeySignature: string | null): Promise<void>;
}

const wireUpload = (upload: KeysetUpload): KeysetUploadWire => ({
  envelope: toBase64Url(upload.envelope),
  wrappedAuthKey: toBase64Url(upload.wrappedAuthKey),
  state: toBase64Url(upload.state),
  tag: toBase64Url(upload.tag),
});

/** Step one of setup: make the keys and show the recovery key. Nothing is sent. */
export async function prepareKeys(api: KeysApi): Promise<NewKeyset> {
  const { userId, nonce } = await api.nonce('register');
  return createKeyset({ userId, nonce: fromBase64Url(nonce) });
}

/**
 * Step two, after the person has saved the recovery key: register, check that what the server now holds opens with
 * it, and keep the key on this device. A nonce is single use and expires, so a late registration asks for another.
 */
export async function registerKeys(api: KeysApi, store: DeviceStore, userId: string, made: NewKeyset, devicePassphrase: string): Promise<UnlockedKeys> {
  // Made first: a passphrase that is refused must not leave keys registered that this device does not have.
  const provisional = await createDeviceRecord(devicePassphrase, made.masterKey, {
    keysetId: made.keysetId,
    epoch: 1,
    stateHash: new Uint8Array(32),
  });
  const served = await api.register(wireUpload(made.upload), toBase64Url(made.upload.signature));
  const bundle = bundleFromWire(served);
  const verified = await verifyKeyset(made.masterKey, bundle, null);
  if (verified.current.keysetId !== made.keysetId) throw new KeysetVerificationError('wrong-keyset');
  await store.save(userId, await withPin(provisional, devicePassphrase, made.masterKey, verified.pin));
  return toUnlockedKeys(userId, made.masterKey, bundle, verified);
}

async function servedBundle(api: KeysApi, sinceEpoch?: number): Promise<KeysetBundle> {
  const wire = await api.get(sinceEpoch);
  if (!wire) throw new KeysetVerificationError('malformed');
  return bundleFromWire(wire);
}

/** The usual case: this browser already holds the key. The pin refuses an older or forked keyset. */
export async function unlockOnDevice(api: KeysApi, store: DeviceStore, userId: string, devicePassphrase: string): Promise<UnlockedKeys> {
  const record = await store.load(userId);
  if (!record) throw new Error('This browser holds no key for this account');
  const { masterKey, pin } = await openDeviceRecord(devicePassphrase, record);
  const bundle = await servedBundle(api, pin.epoch);
  const verified = await verifyKeyset(masterKey, bundle, pin);
  if (verified.current.epoch > pin.epoch) await store.save(userId, await withPin(record, devicePassphrase, masterKey, verified.pin));
  return toUnlockedKeys(userId, masterKey, bundle, verified);
}

/** A new browser, or a forgotten device passphrase: the recovery key, then a passphrase for this browser. */
export async function unlockWithRecoveryKey(api: KeysApi, store: DeviceStore, userId: string, recoveryText: string, devicePassphrase: string): Promise<UnlockedKeys> {
  const bundle = await servedBundle(api);
  const { masterKey, verified } = await openKeysetWithRecoveryKey(recoveryText, bundle, null);
  await store.save(userId, await createDeviceRecord(devicePassphrase, masterKey, verified.pin));
  return toUnlockedKeys(userId, masterKey, bundle, verified);
}

// ── Changing keys ─────────────────────────────────────────────────────────

export interface StagedChange {
  change: PendingChange;
  /** Set for a new recovery key: it must be typed back before anything is committed. */
  recoveryText: string | null;
  /** What the change was signed over. A Google re-authentication must carry it; asking for another retires it. */
  nonce: string;
}

export async function prepareChange(api: KeysApi, keys: UnlockedKeys, kind: 'recovery-key' | 'signing-key'): Promise<StagedChange> {
  const { userId, nonce } = await api.nonce('change');
  const challenge = { userId, nonce: fromBase64Url(nonce) };
  if (kind === 'signing-key') {
    return { change: await buildAuthKeyReplacement(challenge, keys.masterKey, keys.keyset, keys.bundle), recoveryText: null, nonce };
  }
  const made = await buildRecoveryRotation(challenge, keys.masterKey, keys.keyset, keys.bundle);
  return { change: made.change, recoveryText: made.recoveryText, nonce };
}

/**
 * Stages the change (which needs a fresh sign-in and the emailed code), reads back what the server stored, checks it
 * with the key already held, and only then sends the signatures.
 */
export async function commitChange(
  api: KeysApi,
  keys: UnlockedKeys,
  staged: StagedChange,
  reauth: { password: string } | { googleIdToken: string },
  emailCode: string,
  retypedRecoveryKey: string | null,
): Promise<UnlockedKeys> {
  if (staged.recoveryText !== null && retypedRecoveryKey === null) throw new Error('Type the new recovery key to confirm it');
  await api.stage(wireUpload(staged.change.upload), reauth, emailCode);
  try {
    const stored = await api.pending();
    if (!stored) throw new KeysetVerificationError('malformed');
    const pending: KeysetBundle = {
      chain: [{ state: fromBase64Url(stored.state), tag: fromBase64Url(stored.tag) }],
      envelope: fromBase64Url(stored.envelope),
      wrappedAuthKey: fromBase64Url(stored.wrappedAuthKey),
    };
    const verified = await confirmPendingChange(keys.masterKey, keys.keyset, keys.bundle.chain, pending, retypedRecoveryKey);
    await api.commit(
      toBase64Url(staged.change.upload.signature),
      staged.change.newKeySignature ? toBase64Url(staged.change.newKeySignature) : null,
    );
    const bundle: KeysetBundle = { ...pending, chain: [...keys.bundle.chain, ...pending.chain] };
    return toUnlockedKeys(keys.userId, keys.masterKey, bundle, verified);
  } catch (err) {
    await api.cancel().catch(() => {});
    throw err;
  }
}
