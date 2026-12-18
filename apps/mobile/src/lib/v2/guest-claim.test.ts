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
const patch = vi.fn();
const { ApiClientError } = vi.hoisted(() => ({
  ApiClientError: class extends Error {
    constructor(readonly code: string, message: string, readonly status: number) {
      super(message);
    }
  },
}));
vi.mock('../api-client', () => ({
  ApiClientError,
  guestApi: { claim: (...a: unknown[]) => claim(...a) },
  capsulesApi: { get: (...a: unknown[]) => get(...a), patch: (...a: unknown[]) => patch(...a) },
}));

const loadGuestDraft = vi.fn();
const saveGuestDraft = vi.fn();
const clearGuestDraft = vi.fn(async () => {});
vi.mock('./guest-draft-store', () => ({
  readGuestDraft: () => loadGuestDraft(),
  saveGuestDraft: (...a: unknown[]) => saveGuestDraft(...a),
  clearGuestDraft: () => clearGuestDraft(),
}));

/** The account's on-phone draft for the capsule, as a one-row store. */
let accountDraft: unknown = null;
const saveLocalDraft = vi.fn();
vi.mock('../local-draft-store', () => ({
  saveLocalDraft: (...a: unknown[]) => saveLocalDraft(...a),
  loadLocalDraft: async () => (accountDraft ? { status: 'found', draft: accountDraft } : { status: 'none' }),
}));
vi.mock('./letter', () => ({ storedDigest: (stored: string) => `digest:${stored}` }));

const { claimGuestCapsule } = await import('./guest-claim');
const { saveGuest, loadGuest } = await import('./guest-store');
const { textToEnvelope } = await import('../letter-envelope');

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
    patch.mockReset().mockResolvedValue({});
    loadGuestDraft.mockReset().mockResolvedValue(null);
    saveGuestDraft.mockReset().mockResolvedValue(undefined);
    clearGuestDraft.mockClear();
    accountDraft = null;
    saveLocalDraft.mockReset().mockImplementation(async (_keys, _id, draft) => void (accountDraft = draft));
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

  describe('an unsealed letter', () => {
    const unsealed = { ...guest, capsule: { ...guest.capsule, sealed: false } };
    const files = { 'media-1': { name: 'beach.jpg', mime: 'image/jpeg' } };
    const opensAt = '2030-01-01T09:00:00.000Z';
    const letter = { text: 'Dear me', unlockAt: opensAt, files };
    const written = { envelope: textToEnvelope('Dear me'), files };
    const server = (over: object = {}) =>
      get.mockResolvedValue({
        capsule: { id: 'cap-1', state: 'draft', ownerKeyWrap: 'wrap', contentDocEnc: null, unlockAt: null, ...over },
      });
    const refused = () => claim.mockRejectedValue(new ApiClientError('guest_session_invalid', 'already claimed', 401));
    const expectLetterKept = async () => {
      expect(clearGuestDraft).not.toHaveBeenCalled();
      expect(await loadGuest()).not.toBeNull();
    };

    beforeEach(async () => {
      await saveGuest(unsealed);
      loadGuestDraft.mockResolvedValue(letter);
      server();
    });

    it('is in the account draft, with its file names, before the phone copy goes', async () => {
      clearGuestDraft.mockImplementationOnce(async () => expect(accountDraft).toEqual(written));
      expect(await claimGuestCapsule(keys)).toBe('claimed');
      expect(saveLocalDraft).toHaveBeenCalledWith(keys, 'cap-1', written);
      expect(clearGuestDraft).toHaveBeenCalled();
      expect(await loadGuest()).toBeNull();
    });

    it('is moved as soon as the claim is accepted, even if the read-back then fails', async () => {
      get.mockRejectedValue(new ApiClientError('network_error', 'offline', 0));
      expect(await claimGuestCapsule(keys)).toBe('failed');
      expect(accountDraft).toEqual(written);
      await expectLetterKept();
    });

    it('stays on the phone when the account draft cannot be written', async () => {
      saveLocalDraft.mockRejectedValue(new Error('disk full'));
      expect(await claimGuestCapsule(keys)).toBe('failed');
      await expectLetterKept();
    });

    it('stays on the phone when the write cannot be read back', async () => {
      saveLocalDraft.mockResolvedValue(undefined);
      expect(await claimGuestCapsule(keys)).toBe('failed');
      await expectLetterKept();
    });

    it('stays on the phone, unclaimed, when it cannot be decrypted', async () => {
      loadGuestDraft.mockRejectedValue(new Error('cannot decrypt'));
      expect(await claimGuestCapsule(keys)).toBe('failed');
      expect(claim).not.toHaveBeenCalled();
      await expectLetterKept();
    });

    it('is not destroyed when a claim accepted now meets a different account draft', async () => {
      const other = { envelope: textToEnvelope('something else'), files: {} };
      accountDraft = other;
      expect(await claimGuestCapsule(keys)).toBe('claimed');
      expect(accountDraft).toBe(other);
      expect(clearGuestDraft).not.toHaveBeenCalled();
    });

    it('stays on the phone when the claim fails', async () => {
      claim.mockRejectedValue(new ApiClientError('network_error', 'offline', 0));
      get.mockRejectedValue(new ApiClientError('not_found', 'not yours', 404));
      expect(await claimGuestCapsule(keys)).toBe('failed');
      expect(saveLocalDraft).not.toHaveBeenCalled();
      await expectLetterKept();
    });

    it('is moved when the server claimed the capsule but the reply was lost', async () => {
      refused();
      expect(await claimGuestCapsule(keys)).toBe('claimed');
      expect(accountDraft).toEqual(written);
      expect(await loadGuest()).toBeNull();
    });

    it('never replaces a newer account draft, and is not destroyed', async () => {
      const newer = { envelope: textToEnvelope('written in the account'), files: {} };
      accountDraft = newer;
      refused();
      expect(await claimGuestCapsule(keys)).toBe('claimed');
      expect(accountDraft).toBe(newer);
      expect(clearGuestDraft).not.toHaveBeenCalled();
      expect(saveGuestDraft).toHaveBeenCalledWith({ ...letter, files: {} });
      expect(await loadGuest()).toBeNull();
    });

    it('never replaces a newer letter already on the server, and is not destroyed', async () => {
      server({ contentDocEnc: 'WRITTEN-SINCE' });
      refused();
      expect(await claimGuestCapsule(keys)).toBe('claimed');
      expect(saveLocalDraft).not.toHaveBeenCalled();
      expect(clearGuestDraft).not.toHaveBeenCalled();
    });

    it('replaces the older copy a failed guest seal left on the server', async () => {
      await saveGuest({ ...unsealed, capsule: { ...unsealed.capsule, pin: { hash: 'digest:OLD' } as never } });
      server({ contentDocEnc: 'OLD' });
      refused();
      expect(await claimGuestCapsule(keys)).toBe('claimed');
      expect(accountDraft).toEqual(written);
    });

    it('brings the chosen opening date with it', async () => {
      await claimGuestCapsule(keys);
      expect(patch).toHaveBeenCalledWith('cap-1', { unlockAt: opensAt });
    });

    it('does not replace a date already set on the account', async () => {
      server({ unlockAt: '2031-01-01T09:00:00.000Z' });
      await claimGuestCapsule(keys);
      expect(patch).not.toHaveBeenCalled();
    });

    it('goes on without a date the server refuses', async () => {
      patch.mockRejectedValue(new ApiClientError('validation_error', 'too far ahead', 400));
      expect(await claimGuestCapsule(keys)).toBe('claimed');
    });

    it('keeps the date for a later attempt when it could not be sent, without moving the letter twice', async () => {
      patch.mockRejectedValueOnce(new ApiClientError('network_error', 'offline', 0));
      expect(await claimGuestCapsule(keys)).toBe('failed');
      await expectLetterKept();
      // Meanwhile the writing screen saved the moved letter and dropped its local row.
      accountDraft = null;
      server({ contentDocEnc: 'SAVED-BY-COMPOSE' });
      refused();
      expect(await claimGuestCapsule(keys)).toBe('claimed');
      expect(saveLocalDraft).toHaveBeenCalledTimes(1);
      expect(patch).toHaveBeenLastCalledWith('cap-1', { unlockAt: opensAt });
      expect(clearGuestDraft).toHaveBeenCalled();
    });
  });
});
