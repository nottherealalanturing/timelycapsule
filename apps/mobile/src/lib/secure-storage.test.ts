import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
const setItemAsync = vi.fn(async (key: string, value: string, _options?: unknown) => {
  store.set(key, value);
});
const getItemAsync = vi.fn(async (key: string, _options?: unknown) => store.get(key) ?? null);
const deleteItemAsync = vi.fn(async (key: string, _options?: unknown) => {
  store.delete(key);
});

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: (key: string, options?: unknown) => getItemAsync(key, options),
  setItemAsync: (key: string, value: string, options?: unknown) => setItemAsync(key, value, options),
  deleteItemAsync: (key: string, options?: unknown) => deleteItemAsync(key, options),
}));

const { deleteSecret, getSecret, setSecret } = await import('./secure-storage');

describe('secure-storage.ts', () => {
  beforeEach(() => {
    store.clear();
    setItemAsync.mockClear();
    getItemAsync.mockClear();
    deleteItemAsync.mockClear();
  });

  it('writes every secret as WHEN_UNLOCKED_THIS_DEVICE_ONLY', async () => {
    await setSecret('tc2_guest', 'x');
    expect(setItemAsync).toHaveBeenCalledWith('tc2_guest', 'x', { keychainAccessible: 6 });
  });

  it('never asks for authentication or a different service, so reads match what other code stored', async () => {
    await setSecret('a', '1');
    const options = setItemAsync.mock.calls[0]![2] as Record<string, unknown>;
    expect(Object.keys(options)).toEqual(['keychainAccessible']);
  });

  it('round-trips a value and returns null once deleted', async () => {
    await setSecret('a', '1');
    expect(await getSecret('a')).toBe('1');
    await deleteSecret('a');
    expect(await getSecret('a')).toBeNull();
  });

  it('reads and deletes carry no accessibility option', async () => {
    await getSecret('a');
    await deleteSecret('a');
    expect(getItemAsync).toHaveBeenCalledWith('a', undefined);
    expect(deleteItemAsync).toHaveBeenCalledWith('a', undefined);
  });

  it('propagates a write failure instead of hiding it', async () => {
    setItemAsync.mockRejectedValueOnce(new Error('keychain unavailable'));
    await expect(setSecret('a', '1')).rejects.toThrow('keychain unavailable');
  });
});
