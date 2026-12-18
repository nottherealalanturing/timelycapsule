import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const deletedFiles = vi.hoisted(() => [] as string[]);
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(public readonly uri: string) {}
    get exists() {
      return !deletedFiles.includes(this.uri);
    }
    delete() {
      deletedFiles.push(this.uri);
    }
  },
}));

const createSession = vi.fn();
const deleteMedia = vi.fn();
const listMedia = vi.fn(async () => ({ data: [] as { id: string; status: string; position: number; sizeBytes: number }[] }));
const sealCapsule = vi.fn();
vi.mock('../api-client', () => ({
  ApiClientError: class extends Error {},
  guestApi: {
    createSession: () => createSession(),
    createCapsule: async () => ({ id: 'capsule-1', recipientToken: 'token', recipientId: 'recipient' }),
    patchCapsule: async () => ({}),
    sealCapsule: (...args: unknown[]) => sealCapsule(...args),
    media: { list: () => listMedia(), delete: (...args: unknown[]) => deleteMedia(...args) },
  },
}));
vi.mock('@tc/crypto/v2', () => ({
  RAW_KEY_OVERHEAD: 28,
  newGuestCapsuleKey: () => ({ record: {} }),
  restoreGuestCapsuleKey: () => new Uint8Array(32),
  buildSealedLetter: async () => ({ contentDocEnc: 'sealed', pin: { hash: 'hash' } }),
  buildShareLink: vi.fn(),
  encryptAttachment: vi.fn(),
}));
const encloseMedia = vi.fn();
vi.mock('../media-upload', () => ({ encloseMedia: (...args: unknown[]) => encloseMedia(...args), randomIdempotencyKey: () => 'key' }));
vi.mock('../binary-transfer', () => ({ downloadBytes: vi.fn() }));
vi.mock('../letter-envelope', () => ({ textToEnvelope: vi.fn() }));
vi.mock('../recipient-links', () => ({ webOrigin: () => 'https://example.test' }));
vi.mock('./guest-draft-store', () => ({ loadGuestDraft: async () => null, saveGuestDraft: async () => {}, clearGuestDraft: async () => {} }));
vi.mock('./guest-store', () => ({ loadGuest: async () => null, saveGuest: async () => {} }));
vi.mock('./letter', () => ({ sealableLetter: vi.fn(), withFileInfo: (m: unknown) => m }));

const { useGuestCapsule } = await import('./use-guest-capsule');

const URI = 'file:///cache/ExpoAudio/take.m4a';
const take = { uri: URI, name: 'take.m4a', mimeType: 'audio/mp4', sizeBytes: null, isRecording: true };

async function attach() {
  let latest!: ReturnType<typeof useGuestCapsule>;
  function Harness() {
    latest = useGuestCapsule();
    return null;
  }
  await act(async () => {
    TestRenderer.create(<Harness />);
  });
  await act(async () => latest.attach(take));
  return latest;
}

describe('guest upload and the recording file', () => {
  beforeEach(() => {
    deletedFiles.length = 0;
    createSession.mockReset().mockResolvedValue({ guestToken: 'guest' });
    encloseMedia.mockReset().mockResolvedValue(undefined);
  });

  it('deletes the file after a successful upload', async () => {
    await attach();
    expect(deletedFiles).toEqual([URI]);
  });

  it('keeps the file when the upload fails', async () => {
    encloseMedia.mockRejectedValue(new Error('network'));
    await attach();
    expect(deletedFiles).toEqual([]);
  });

  it('keeps the file when the upload could not even start', async () => {
    createSession.mockRejectedValue(new Error('offline'));
    await attach();
    expect(encloseMedia).not.toHaveBeenCalled();
    expect(deletedFiles).toEqual([]);
  });

  it('says nothing is wrong when the sender cancels a file', async () => {
    encloseMedia.mockResolvedValue(null);
    const guest = await attach();
    expect(guest.problem).toBeNull();
    expect(deletedFiles).toEqual([URI]);
  });
});

/** The hook as the screen sees it: `.current` is always the latest render. */
async function mount() {
  const guest = {} as { current: ReturnType<typeof useGuestCapsule> };
  function Harness() {
    guest.current = useGuestCapsule();
    return null;
  }
  await act(async () => {
    TestRenderer.create(<Harness />);
  });
  return guest;
}

/** An upload that gets as far as a server row, then drops. */
const dropsAfterTicket = async (...args: unknown[]) => {
  (args[4] as (p: { mediaId: string }) => void)({ mediaId: 'media-1' });
  throw new Error('network');
};

describe('a guest file that did not go up', () => {
  beforeEach(() => {
    deletedFiles.length = 0;
    createSession.mockReset().mockResolvedValue({ guestToken: 'guest' });
    encloseMedia.mockReset().mockResolvedValue(undefined);
    deleteMedia.mockReset().mockResolvedValue(undefined);
  });

  it('stays listed with its reason, even after a later file succeeds', async () => {
    encloseMedia.mockRejectedValueOnce(new Error('network'));
    const guest = await mount();
    await act(async () => guest.current.attach(take));
    await act(async () => guest.current.attach({ ...take, uri: 'file:///photo.jpg', isRecording: false }));

    expect(guest.current.failed).toEqual([
      expect.objectContaining({ media: take, message: 'That file could not be added. Try again.', retryable: true }),
    ]);
    expect(deletedFiles).toEqual([]);
  });

  it('retries the same take, deleting the half-sent row first, and then releases it', async () => {
    encloseMedia.mockImplementationOnce(dropsAfterTicket);
    const guest = await mount();
    await act(async () => guest.current.attach(take));
    await act(async () => guest.current.retryAttachment(guest.current.failed[0]!.id));

    expect(deleteMedia).toHaveBeenCalledWith('guest', 'media-1');
    expect(deleteMedia.mock.invocationCallOrder[0]!).toBeLessThan(encloseMedia.mock.invocationCallOrder[1]!);
    expect(encloseMedia.mock.calls[1]![1]).toBe(take);
    expect(guest.current.failed).toEqual([]);
    expect(deletedFiles).toEqual([URI]);
  });

  it('releases the take when the person removes it', async () => {
    encloseMedia.mockRejectedValue(new Error('network'));
    const guest = await mount();
    await act(async () => guest.current.attach(take));
    await act(async () => guest.current.removeFailed(guest.current.failed[0]!.id));

    expect(guest.current.failed).toEqual([]);
    expect(deletedFiles).toEqual([URI]);
  });

  it('keeps the take listed when its half-sent row cannot be deleted', async () => {
    encloseMedia.mockImplementationOnce(dropsAfterTicket);
    deleteMedia.mockRejectedValue(new Error('offline'));
    const guest = await mount();
    await act(async () => guest.current.attach(take));
    await act(async () => guest.current.removeFailed(guest.current.failed[0]!.id));

    expect(guest.current.failed).toHaveLength(1);
    expect(guest.current.problem).toBe('That file could not be removed. Try again.');
    expect(deletedFiles).toEqual([]);
  });

  it('lists a file that is over the 5 MB allowance', async () => {
    const guest = await mount();
    await act(async () => guest.current.attach({ ...take, sizeBytes: 6 * 1024 * 1024 }));

    expect(encloseMedia).not.toHaveBeenCalled();
    expect(guest.current.failed[0]!.message).toContain('5 MB');
  });
});

describe('guest uploads whose outcome the server knows', () => {
  const row = (status: string) => ({ data: [{ id: 'media-1', status, position: 0, sizeBytes: 10 }] });
  const nothing = { data: [] };

  beforeEach(() => {
    deletedFiles.length = 0;
    createSession.mockReset().mockResolvedValue({ guestToken: 'guest' });
    encloseMedia.mockReset().mockResolvedValue(undefined);
    deleteMedia.mockReset().mockResolvedValue(undefined);
    listMedia.mockReset().mockResolvedValue(nothing);
    sealCapsule.mockReset().mockResolvedValue({});
  });

  const readyToSeal = async () => {
    const guest = await mount();
    await act(async () => guest.current.setUnlockAt(new Date(Date.now() + 86_400_000)));
    return guest;
  };

  it('keeps a file the server finished when only the reply was lost, without sending it again', async () => {
    encloseMedia.mockImplementationOnce(dropsAfterTicket);
    const guest = await mount();
    listMedia.mockResolvedValueOnce(nothing).mockResolvedValue(row('ready'));
    await act(async () => guest.current.attach(take));

    expect(guest.current.failed).toEqual([]);
    expect(encloseMedia).toHaveBeenCalledTimes(1);
    expect(deleteMedia).not.toHaveBeenCalled();
    expect(guest.current.phase).toMatchObject({ media: [{ id: 'media-1' }] });
  });

  it('counts a row the server no longer has as removed', async () => {
    encloseMedia.mockImplementationOnce(dropsAfterTicket);
    deleteMedia.mockRejectedValue(Object.assign(new (await import('../api-client')).ApiClientError('not_found', 'gone', 404), { status: 404 }));
    const guest = await mount();
    await act(async () => guest.current.attach(take));
    await act(async () => guest.current.removeFailed(guest.current.failed[0]!.id));

    expect(guest.current.failed).toEqual([]);
  });

  it('seals after clearing the row behind a file already shown as not added', async () => {
    encloseMedia.mockImplementationOnce(dropsAfterTicket);
    const guest = await readyToSeal();
    await act(async () => guest.current.attach(take));
    listMedia.mockResolvedValue(row('uploading'));
    await act(async () => guest.current.seal());

    expect(deleteMedia).toHaveBeenCalledWith('guest', 'media-1');
    expect(sealCapsule).toHaveBeenCalledTimes(1);
  });

  it('removes an unfinished row the screen never listed, says so, and seals on the next try', async () => {
    const guest = await readyToSeal();
    listMedia.mockResolvedValueOnce(row('uploading'));
    await act(async () => guest.current.seal());

    expect(deleteMedia).toHaveBeenCalledWith('guest', 'media-1');
    expect(sealCapsule).not.toHaveBeenCalled();
    expect(guest.current.problem).toContain('never finished uploading');
    await act(async () => guest.current.seal());
    expect(sealCapsule).toHaveBeenCalledTimes(1);
  });

  it('does not seal a file it said was not added but the server finished, until it has been shown', async () => {
    encloseMedia.mockImplementationOnce(dropsAfterTicket);
    const guest = await readyToSeal();
    await act(async () => guest.current.attach(take));
    listMedia.mockResolvedValue(row('ready'));
    await act(async () => guest.current.seal());

    expect(sealCapsule).not.toHaveBeenCalled();
    expect(deleteMedia).not.toHaveBeenCalled();
    expect(guest.current.failed).toEqual([]);
    expect(guest.current.phase).toMatchObject({ media: [{ id: 'media-1' }] });
  });
});
