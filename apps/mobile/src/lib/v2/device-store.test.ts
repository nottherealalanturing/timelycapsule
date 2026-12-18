import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Account recovery is unchanged by device-only storage: the device record is only a convenience copy of an account's
 * key. On a replacement phone it is simply absent, and signing in again with the passphrase or recovery key writes a
 * fresh one. Nothing here depends on the record travelling between phones.
 */
const store = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: vi.fn(async (key: string) => store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => void store.set(key, value)),
  deleteItemAsync: vi.fn(async (key: string) => void store.delete(key)),
}));

const { deviceStore, hasSeenNewFormat } = await import('./device-store');

const record = { keysetId: 'k1', recordId: 'r1', inner: new Uint8Array([9, 8, 7, 6]) };

describe('deviceStore on a replacement phone', () => {
  beforeEach(() => store.clear());

  it('has no record and has not seen the new format, so the passphrase or recovery-key path runs', async () => {
    expect(await deviceStore.load('user-1')).toBeNull();
    expect(await hasSeenNewFormat('user-1')).toBe(false);
  });

  it('after recovery writes a record, the phone loads it back byte for byte', async () => {
    await deviceStore.save('user-1', record);
    expect(await deviceStore.load('user-1')).toEqual(record);
    expect(await hasSeenNewFormat('user-1')).toBe(true);
  });

  it('removing the record on sign-out keeps the seen marker, as before', async () => {
    await deviceStore.save('user-1', record);
    await deviceStore.remove('user-1');
    expect(await deviceStore.load('user-1')).toBeNull();
    expect(await hasSeenNewFormat('user-1')).toBe(true);
  });

  it('records for different accounts are kept apart', async () => {
    await deviceStore.save('user-1', record);
    expect(await deviceStore.load('user-2')).toBeNull();
  });
});
