import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Guest capsule claiming and the device-only guest key. Storage is a fake SecureStore; the crypto calls are stubs
 * because their formats are covered by `@tc/crypto`'s own tests: what matters here is when the phone's copy of the
 * key is used, kept and dropped.
 */
const store = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: vi.fn(async (key: string) => store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => void store.set(key, value)),
  deleteItemAsync: vi.fn(async (key: string) => void store.delete(key)),
}));
vi.mock('expo-sqlite', () => ({ openDatabaseAsync: vi.fn() }));

const restoreGuestCapsuleKey = vi.fn((_record: string, _id: string) => new Uint8Array(32));
const ownerWrapFor = vi.fn(async () => 'wrap');
const openCapsuleKey = vi.fn(async () => new Uint8Array(32));
vi.mock('@tc/crypto/v2', () => ({ restoreGuestCapsuleKey, ownerWrapFor, openCapsuleKey }));

const claim = vi.fn();
const get = vi.fn();
vi.mock('../api-client', () => ({ guestApi: { claim: (...a: unknown[]) => claim(...a) }, capsulesApi: { get: (...a: unknown[]) => get(...a) } }));
vi.mock('./guest-draft-store', () => ({ clearGuestDraft: vi.fn(async () => {}) }));

const { claimGuestCapsule } = await import('./guest-claim');
const { saveGuest, loadGuest } = await import('./guest-store');

const guest = {
  token: 'guest-token',
  capsule: { capsuleId: 'cap-1', recipientId: 'rec-1', recipientToken: 'rt', keyRecord: 'tc2.guest.cap-1.KEY', pin: null, sealed: true },
};
const keys = {} as never;

describe('claimGuestCapsule', () => {
  beforeEach(() => {
    store.clear();
    claim.mockReset().mockResolvedValue(undefined);
    get.mockReset().mockResolvedValue({ capsule: { id: 'cap-1', ownerKeyWrap: 'wrap' } });
    ownerWrapFor.mockClear();
    openCapsuleKey.mockClear().mockResolvedValue(new Uint8Array(32));
  });

  it('claims with the key held on this phone, then drops the phone copy', async () => {
    await saveGuest(guest);
    expect(await claimGuestCapsule(keys)).toBe('claimed');
    expect(claim).toHaveBeenCalledWith({ guestToken: 'guest-token', wraps: [{ capsuleId: 'cap-1', ownerKeyWrap: 'wrap' }] });
    expect(restoreGuestCapsuleKey).toHaveBeenCalledWith('tc2.guest.cap-1.KEY', 'cap-1');
    expect(await loadGuest()).toBeNull();
  });

  it('keeps the phone copy when the server read-back fails, so the claim can be retried', async () => {
    await saveGuest(guest);
    openCapsuleKey.mockRejectedValueOnce(new Error('cannot open'));
    expect(await claimGuestCapsule(keys)).toBe('failed');
    expect((await loadGuest())?.capsule?.keyRecord).toBe('tc2.guest.cap-1.KEY');
  });

  it('on a replacement phone with no guest key there is nothing to claim and nothing is sent', async () => {
    // Device-only storage: a restored backup does not carry tc2_guest, so the store is empty here.
    expect(await claimGuestCapsule(keys)).toBe('nothing');
    expect(claim).not.toHaveBeenCalled();
  });

  it('a guest session without a capsule has nothing to claim', async () => {
    await saveGuest({ token: 't', capsule: null });
    expect(await claimGuestCapsule(keys)).toBe('nothing');
    expect(claim).not.toHaveBeenCalled();
  });

  it('a guest entry written before the device-only policy (same JSON, no options) is claimed the same way', async () => {
    store.set('tc2_guest', JSON.stringify(guest));
    expect(await claimGuestCapsule(keys)).toBe('claimed');
  });
});
