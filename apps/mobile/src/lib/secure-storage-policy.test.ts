import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Keychain policy, tested at the edge: every SecureStore write made by any store in the app carries
 * `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, and nothing but `secure-storage.ts` can reach expo-secure-store to skip it.
 */
const DEVICE_ONLY = 6;
const store = new Map<string, string>();
const writes: { key: string; options: unknown }[] = [];

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: vi.fn(async (key: string) => store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string, options?: unknown) => {
    writes.push({ key, options });
    store.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    store.delete(key);
  }),
}));
vi.mock('expo-sqlite', () => ({ openDatabaseAsync: vi.fn() }));

const { setTokens } = await import('./token-store');
const { saveRecipientToken } = await import('./recipient-token-store');
const { getLocalDraftKey, _resetLocalDraftKeyCacheForTests } = await import('./local-draft-key');
const { deviceStore } = await import('./v2/device-store');
const { savePin } = await import('./v2/pins');
const { saveGuest, loadGuest } = await import('./v2/guest-store');

function expectAllDeviceOnly(keys: string[]) {
  const seen = writes.map((w) => w.key);
  for (const key of keys) expect(seen.some((k) => k === key || k.startsWith(key)), `${key} was written`).toBe(true);
  expect(writes.length).toBeGreaterThan(0);
  for (const write of writes) {
    expect(write.options, `${write.key} must be written device-only`).toEqual({ keychainAccessible: DEVICE_ONLY });
  }
}

describe('Keychain policy: every write is device-only', () => {
  beforeEach(() => {
    store.clear();
    writes.length = 0;
    _resetLocalDraftKeyCacheForTests();
  });

  it('session tokens', async () => {
    await setTokens({ accessToken: 'a', refreshToken: 'r' });
    expectAllDeviceOnly(['tc_access_token', 'tc_refresh_token']);
  });

  it('one-time recipient tokens and their index', async () => {
    await saveRecipientToken('acct', 'rec', 'tok');
    expectAllDeviceOnly(['tc_recipient_index_acct_0', 'tc_recipient_token_acct_rec']);
  });

  it('the local draft key', async () => {
    await getLocalDraftKey();
    expectAllDeviceOnly(['tc_local_draft_key']);
  });

  it('the passphrase-wrapped device record and its seen marker', async () => {
    await deviceStore.save('user-1', { keysetId: 'k', recordId: 'r', inner: new Uint8Array([1, 2, 3]) });
    expectAllDeviceOnly(['tc2_device_user-1', 'tc2_seen_user-1']);
  });

  it('capsule pins', async () => {
    await savePin({ capsuleId: 'cap-1', revision: 1, hash: 'h' });
    expectAllDeviceOnly(['tc2_pin_cap-1']);
  });

  it('the guest session, including the capsule key (tc2_guest)', async () => {
    await saveGuest({ token: 't', capsule: null });
    expectAllDeviceOnly(['tc2_guest']);
  });

  it('values written before this policy (no options) are still read, so nothing existing is stranded', async () => {
    store.set('tc2_guest', JSON.stringify({ token: 'old', capsule: null }));
    expect(await loadGuest()).toEqual({ token: 'old', capsule: null });
    store.set('tc2_device_user-1', JSON.stringify({ keysetId: 'k', recordId: 'r', inner: 'AQID' }));
    expect(await deviceStore.load('user-1')).toMatchObject({ keysetId: 'k', recordId: 'r' });
  });
});

describe('Keychain policy: nothing bypasses the wrapper', () => {
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sourceFiles(path);
      return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });
  }

  it('only secure-storage.ts imports expo-secure-store', () => {
    const importers = [...sourceFiles(join(__dirname, '..')), ...sourceFiles(join(__dirname, '../../app'))].filter((file) =>
      /from\s+['"]expo-secure-store['"]/.test(readFileSync(file, 'utf8')),
    );
    expect(importers.map((f) => f.split('/').pop())).toEqual(['secure-storage.ts']);
  });
});
