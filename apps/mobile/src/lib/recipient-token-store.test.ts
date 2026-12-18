import { beforeEach, describe, expect, it, vi } from 'vitest';

const device = new Map<string, string>();
const deleteItem = vi.fn();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (key: string) => device.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void device.set(key, value),
  deleteItemAsync: (key: string) => deleteItem(key),
}));

let store = await import('./recipient-token-store');

beforeEach(() => {
  device.clear();
  deleteItem.mockReset().mockImplementation(async (key: string) => void device.delete(key));
});

describe('recipient token store', () => {
  it('keeps each account to its own tokens, and clears only the account logging out', async () => {
    await store.saveRecipientToken('a', 'r1', 'a-token');
    await store.saveRecipientToken('b', 'r1', 'b-token');
    expect(await store.getRecipientToken('a', 'r1')).toBe('a-token');
    expect(await store.getRecipientToken('b', 'r1')).toBe('b-token');
    expect(await store.getRecipientToken('c', 'r1')).toBeNull();

    await store.clearRecipientTokens('a');

    expect(await store.getRecipientToken('a', 'r1')).toBeNull();
    expect(await store.getRecipientToken('b', 'r1')).toBe('b-token');
    expect([...device.keys()].filter((k) => k.includes('_a_'))).toEqual([]);
  });

  it('survives an app restart, and logout still finds everything afterwards', async () => {
    await store.saveRecipientToken('a', 'r1', 'a-token');
    vi.resetModules();
    store = await import('./recipient-token-store');

    expect(await store.getRecipientToken('a', 'r1')).toBe('a-token');
    await store.clearRecipientTokens('a');
    expect(device.size).toBe(0);
  });

  it('clears more recipients than fit in one index page, including ones saved at once', async () => {
    await Promise.all(Array.from({ length: 95 }, (_, i) => store.saveRecipientToken('a', `r${i}`, `t${i}`)));
    expect(await store.getRecipientToken('a', 'r94')).toBe('t94');
    for (const [key, value] of device) if (key.startsWith('tc_recipient_index_')) expect(value.length).toBeLessThan(2048);

    await store.clearRecipientTokens('a');

    expect(device.size).toBe(0);
  });

  it('reports saved links only for the account that has them, and not after removal', async () => {
    expect(await store.hasRecipientTokens('a')).toBe(false);
    await store.saveRecipientToken('a', 'r1', 'a-token');
    expect(await store.hasRecipientTokens('a')).toBe(true);
    expect(await store.hasRecipientTokens('b')).toBe(false);
    await store.forgetRecipientToken('a', 'r1');
    expect(await store.hasRecipientTokens('a')).toBe(false);
  });

  it('retries on the next logout what could not be deleted', async () => {
    await store.saveRecipientToken('a', 'r1', 'a-token');
    deleteItem.mockRejectedValueOnce(new Error('keystore locked'));
    await expect(store.clearRecipientTokens('a')).rejects.toThrow('keystore locked');

    await store.clearRecipientTokens('a');

    expect(device.size).toBe(0);
  });
});
