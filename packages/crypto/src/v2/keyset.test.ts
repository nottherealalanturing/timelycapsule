import { describe, expect, it, vi } from 'vitest';
import * as v2 from './index';

vi.setConfig({ testTimeout: 60_000 });

const key = () => crypto.getRandomValues(new Uint8Array(32));
const id = () => v2.randomUuid();
const challenge = () => ({ userId: id(), nonce: key() });
const bundleOf = (k: v2.NewKeyset | v2.KeysetUpload): v2.KeysetBundle => {
  const u = 'upload' in k ? k.upload : k;
  return { chain: [{ state: u.state, tag: u.tag }], envelope: u.envelope, wrappedAuthKey: u.wrappedAuthKey };
};
const reason = async (p: Promise<unknown>) => p.then(() => 'accepted', (e) => (e instanceof v2.KeysetVerificationError ? e.reason : e.name));

describe('keyset trust against a hostile server', () => {
  it('registers, enrols a second device from the recovery key, and pins', async () => {
    const k = await v2.createKeyset(challenge());
    const first = await v2.verifyKeyset(k.masterKey, bundleOf(k), null);
    const second = await v2.openKeysetWithRecoveryKey(k.recoveryText, bundleOf(k));
    expect(second.masterKey).toEqual(k.masterKey);
    expect(second.verified.pin).toEqual(first.pin);
    await expect(v2.openKeysetWithRecoveryKey(v2.formatRecoveryKey(v2.generateRecoveryKey()), bundleOf(k))).rejects.toThrow(
      v2.WrongRecoveryKeyError,
    );
  });

  it('rejects a substituted public key in every combination, with and without a pin', async () => {
    const mine = await v2.createKeyset(challenge());
    const pin = (await v2.verifyKeyset(mine.masterKey, bundleOf(mine), null)).pin;
    // The attacker is the server: it has its own keys and every byte the client uploaded, but no master key.
    const evil = await v2.createKeyset(challenge());
    const evilPair = v2.generateAuthKeyPair();
    const state = v2.decodeState(mine.upload.state);
    const forged = v2.encodeState({ ...state, publicKey: evilPair.publicKey });
    const attempts: v2.KeysetBundle[] = [
      { ...bundleOf(mine), chain: [{ state: forged, tag: mine.upload.tag }] },
      { ...bundleOf(mine), chain: [{ state: forged, tag: v2.tagState(evil.masterKey, forged) }] },
      { ...bundleOf(mine), wrappedAuthKey: evil.upload.wrappedAuthKey },
      bundleOf(evil),
      { ...bundleOf(mine), envelope: evil.upload.envelope },
    ];
    for (const attempt of attempts) {
      for (const p of [null, pin]) await expect(v2.verifyKeyset(mine.masterKey, attempt, p)).rejects.toThrow(v2.KeysetVerificationError);
      await expect(v2.openKeysetWithRecoveryKey(mine.recoveryText, attempt)).rejects.toThrow();
    }
  });

  it('rejects any altered state field', async () => {
    const k = await v2.createKeyset(challenge());
    for (let i = 0; i < k.upload.state.length; i += 1) {
      const state = k.upload.state.slice();
      state[i]! ^= 1;
      await expect(v2.verifyKeyset(k.masterKey, { ...bundleOf(k), chain: [{ state, tag: k.upload.tag }] }, null)).rejects.toThrow();
    }
  });

  it('follows a rotation, and detects rollback, forks and broken chains from a pin', async () => {
    const k = await v2.createKeyset(challenge());
    const one = await v2.verifyKeyset(k.masterKey, bundleOf(k), null);
    const rotate = async (previous: v2.VerifiedKeyset, current: v2.KeysetUpload) =>
      v2.buildRecoveryRotation(challenge(), k.masterKey, previous, current);
    const second = await rotate(one, k.upload);
    const two = await v2.confirmPendingChange(k.masterKey, one, bundleOf(k).chain, bundleOf(second.change.upload), second.recoveryText);
    expect(two.current.epoch).toBe(2);
    const third = await rotate(two, second.change.upload);
    const chain = [k.upload, second.change.upload, third.change.upload].map((u) => ({ state: u.state, tag: u.tag }));
    const latest = { ...bundleOf(third.change.upload), chain };
    const three = await v2.verifyKeyset(k.masterKey, latest, one.pin);
    expect(three.current.epoch).toBe(3);

    expect(await reason(v2.verifyKeyset(k.masterKey, bundleOf(k), three.pin))).toBe('rollback');
    const fork = await rotate(one, k.upload);
    expect(await reason(v2.verifyKeyset(k.masterKey, bundleOf(fork.change.upload), two.pin))).toBe('fork');
    expect(await reason(v2.verifyKeyset(k.masterKey, { ...latest, chain: [chain[0]!, chain[2]!] }, one.pin))).toBe('broken-chain');
    expect(await reason(v2.verifyKeyset(k.masterKey, { ...latest, chain: [chain[2]!] }, one.pin))).toBe('broken-chain');
    const swapped = { ...latest, chain: [chain[0]!, { state: fork.change.upload.state, tag: fork.change.upload.tag }, chain[2]!] };
    expect(await reason(v2.verifyKeyset(k.masterKey, swapped, one.pin))).toBe('broken-chain');

    // Documented limit: with no pin, an older genuine state is accepted.
    expect((await v2.verifyKeyset(k.masterKey, bundleOf(k), null)).current.epoch).toBe(1);

    // Documented limit: removing the old envelope revokes nothing already copied.
    const fromOldCopy = await v2.openKeysetWithRecoveryKey(k.recoveryText, bundleOf(k));
    expect(fromOldCopy.masterKey).toEqual(k.masterKey);
    await expect(v2.openKeysetWithRecoveryKey(k.recoveryText, latest)).rejects.toThrow(v2.WrongRecoveryKeyError);
  });

  it('refuses to confirm a pending envelope that the re-typed key cannot open', async () => {
    const k = await v2.createKeyset(challenge());
    const one = await v2.verifyKeyset(k.masterKey, bundleOf(k), null);
    const next = await v2.buildRecoveryRotation(challenge(), k.masterKey, one, k.upload);
    await expect(
      v2.confirmPendingChange(k.masterKey, one, bundleOf(k).chain, bundleOf(next.change.upload), k.recoveryText),
    ).rejects.toThrow();
    const junk = { ...bundleOf(next.change.upload), envelope: crypto.getRandomValues(new Uint8Array(81)) };
    await expect(v2.confirmPendingChange(k.masterKey, one, bundleOf(k).chain, junk, next.recoveryText)).rejects.toThrow();
  });

  it('replaces the authorization key with both signatures', async () => {
    const k = await v2.createKeyset(challenge());
    const one = await v2.verifyKeyset(k.masterKey, bundleOf(k), null);
    const c = challenge();
    const change = await v2.buildAuthKeyReplacement(c, k.masterKey, one, k.upload);
    const two = await v2.confirmPendingChange(k.masterKey, one, bundleOf(k).chain, bundleOf(change.upload), null);
    expect(v2.equalBytes(two.current.publicKey, one.current.publicKey)).toBe(false);
    const statement = v2.transitionStatement({
      userId: c.userId, keysetId: one.current.keysetId, oldEpoch: 1, oldStateHash: one.currentHash,
      newStateHash: two.currentHash, nonce: c.nonce,
    });
    expect(v2.verifyBytes(one.current.publicKey, statement, change.upload.signature)).toBe(true);
    expect(v2.verifyBytes(two.current.publicKey, statement, change.newKeySignature!)).toBe(true);
  });

  it('refuses a first state that claims to follow another', async () => {
    const k = await v2.createKeyset(challenge());
    const forged = v2.encodeState({ ...v2.decodeState(k.upload.state), previousHash: new Uint8Array(32).fill(1) });
    const chain = [{ state: forged, tag: v2.tagState(k.masterKey, forged) }];
    await expect(v2.verifyKeyset(k.masterKey, { ...bundleOf(k), chain }, null)).rejects.toMatchObject({ reason: 'broken-chain' });
  });

  it('keeps the master key and the pin together under the device passphrase', async () => {
    const k = await v2.createKeyset(challenge());
    const one = await v2.verifyKeyset(k.masterKey, bundleOf(k), null);
    const record = await v2.createDeviceRecord('my device passphrase', k.masterKey, one.pin);
    expect(Object.keys(record).sort()).toEqual(['inner', 'keysetId', 'recordId']);
    await expect(v2.openDeviceRecord('my device passphrase', record)).resolves.toEqual({ masterKey: k.masterKey, pin: one.pin });
    await expect(v2.openDeviceRecord('not the passphrase!', record)).rejects.toThrow();
    // Any change to the stored bytes or to what they are bound to fails.
    for (const at of [0, 5, 25, record.inner.length - 20, record.inner.length - 1]) {
      const inner = record.inner.slice();
      inner[at]! ^= 1;
      await expect(v2.openDeviceRecord('my device passphrase', { ...record, inner })).rejects.toThrow();
    }
    await expect(v2.openDeviceRecord('my device passphrase', { ...record, recordId: id() })).rejects.toThrow();
    await expect(v2.openDeviceRecord('my device passphrase', { ...record, keysetId: id() })).rejects.toThrow();
  });

  it('refuses a device passphrase that is too short to protect a stored key', async () => {
    const k = await v2.createKeyset(challenge());
    const one = await v2.verifyKeyset(k.masterKey, bundleOf(k), null);
    await expect(v2.createDeviceRecord('too short', k.masterKey, one.pin)).rejects.toThrow(/at least 10/);
  });

  it('moves the pin only by rewriting the record with the passphrase, under a new salt', async () => {
    const k = await v2.createKeyset(challenge());
    const one = await v2.verifyKeyset(k.masterKey, bundleOf(k), null);
    const record = await v2.createDeviceRecord('my device passphrase', k.masterKey, one.pin);
    const pin = { keysetId: one.pin.keysetId, epoch: 2, stateHash: new Uint8Array(32).fill(4) };
    const moved = await v2.withPin(record, 'my device passphrase', k.masterKey, pin);
    expect(moved.recordId).toBe(record.recordId);
    expect(moved.inner.slice(5, 21)).not.toEqual(record.inner.slice(5, 21));
    await expect(v2.openDeviceRecord('my device passphrase', moved)).resolves.toEqual({ masterKey: k.masterKey, pin });
    await expect(v2.withPin(record, 'my device passphrase', k.masterKey, { ...pin, keysetId: id() })).rejects.toThrow();
  });
});
