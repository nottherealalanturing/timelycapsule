import { createKeyset, newNonce, WrongRecoveryKeyError } from '@tc/crypto/v2';
import { describe, expect, it } from 'vitest';
import { registerKeys, unlockOnDevice, unlockWithRecoveryKey } from '../src/lib/v2/account-keys';
import { accountKind } from '../src/lib/v2/account-kind';
import { createDeviceStore, type StoredDevice } from '../src/lib/v2/device-store';
import { neutralMime, readFiles, withFileInfo } from '../src/lib/v2/letter';
import { creationBlocker, fetchProtocol } from '../src/lib/v2/protocol';
import { memoryKeys, memoryStore } from './helpers/keys';

const USER = '7d9e1c44-52aa-4e0b-b1a4-9f2a6c3e5b10';
const PASSPHRASE = 'orchid-lantern-42-tide';
const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

describe('account keys', () => {
  it('register, then unlock on the same device, then on a new one with the recovery key', async () => {
    const api = memoryKeys(USER);
    const store = memoryStore();
    const made = await createKeyset({ userId: USER, nonce: newNonce() });
    const first = await registerKeys(api, store, USER, made, PASSPHRASE);
    expect((await unlockOnDevice(api, store, USER, PASSPHRASE)).masterKey).toEqual(first.masterKey);
    await expect(unlockOnDevice(api, store, USER, 'a different passphrase')).rejects.toThrow();

    const elsewhere = memoryStore();
    await expect(unlockWithRecoveryKey(api, elsewhere, USER, (await createKeyset({ userId: USER, nonce: newNonce() })).recoveryText, PASSPHRASE)).rejects.toThrow(
      WrongRecoveryKeyError,
    );
    expect(elsewhere.records.size).toBe(0);
    expect((await unlockWithRecoveryKey(api, elsewhere, USER, made.recoveryText, PASSPHRASE)).masterKey).toEqual(first.masterKey);
  }, 30_000); // Three Argon2id derivations: slow by design, slower again on a shared CI runner.

  it('registers nothing when the device passphrase is refused', async () => {
    const api = memoryKeys(USER);
    const made = await createKeyset({ userId: USER, nonce: newNonce() });
    await expect(registerKeys(api, memoryStore(), USER, made, 'short')).rejects.toThrow();
    expect(await api.get()).toBeNull();
  });

  it('the stored device record is wrapped with a key that cannot be exported', async () => {
    const stored = new Map<string, StoredDevice>();
    const store = createDeviceStore({
      get: async (id) => stored.get(id),
      put: async (id, value) => void stored.set(id, value),
      delete: async (id) => void stored.delete(id),
    });
    const record = { keysetId: USER, recordId: '2b0c9a3e-1f6d-4c57-9a1e-0c7f4f5b8d21', inner: new Uint8Array([1, 2, 3, 4]) };
    await store.save(USER, record);
    const kept = stored.get(USER)!;
    expect(kept.wrappingKey.extractable).toBe(false);
    expect(new Uint8Array(kept.outer)).not.toEqual(record.inner);
    expect(await store.load(USER)).toEqual(record);
    stored.set(USER, { ...kept, recordId: '5b0c9a3e-1f6d-4c57-9a1e-0c7f4f5b8d21' });
    await expect(store.load(USER)).rejects.toThrow();
  });
});

describe('a server cannot downgrade an account this device knows', () => {
  it('refuses legacy or keyless claims once new-format keys were used here', () => {
    for (const claim of ['legacy', 'none'] as const) expect(accountKind({ cryptoVersion: claim, masterKeyWrap: 'x' }, true)).toBe('refused');
    expect(accountKind({ masterKeyWrap: 'x' }, true)).toBe('refused');
    expect(accountKind({ cryptoVersion: 'v2', masterKeyWrap: null }, true)).toBe('v2');
    expect(accountKind({ masterKeyWrap: 'x' }, false)).toBe('legacy');
    expect(accountKind({ cryptoVersion: 'none', masterKeyWrap: null }, false)).toBe('none');
  });
});

describe('protocol state', () => {
  it('creation is blocked unless the server says the new format is on and not paused', async () => {
    const state = (v2: boolean, creationPaused: boolean) => fetchProtocol(answer(200, { protocol: '2', v2, creationPaused }));
    expect(creationBlocker(await state(true, false))).toBeNull();
    expect(creationBlocker(await state(false, false))).toMatch(/not available/);
    expect(creationBlocker(await state(true, true))).toMatch(/paused/);
    expect(creationBlocker(await fetchProtocol(answer(404, {})))).toMatch(/not available/);
    expect(creationBlocker(undefined)).toMatch(/can’t confirm/);
    await expect(fetchProtocol(answer(500, {}))).rejects.toThrow();
  });
});

describe('what the server is told about a file', () => {
  it('only the broad kind, while the letter keeps the real details', () => {
    expect(neutralMime('image/heic')).toBe('image/jpeg');
    expect(neutralMime('audio/mp4')).toBe('audio/webm');
    expect(neutralMime('application/x-secret-project')).toBe('application/octet-stream');
    const files = readFiles({ files: { a: { name: 'diagnosis.pdf', mime: 'application/pdf', caption: 'read this' }, b: { name: 7 } } });
    expect(Object.keys(files)).toEqual(['a']);
    const shown = withFileInfo({ id: 'a', originalName: 'attachment', mime: 'application/pdf', caption: null }, files);
    expect(shown).toMatchObject({ originalName: 'diagnosis.pdf', caption: 'read this' });
    expect(readFiles(null)).toEqual({});
  });
});
