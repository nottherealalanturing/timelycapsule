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
vi.mock('../api-client', () => ({
  ApiClientError: class extends Error {},
  guestApi: {
    createSession: () => createSession(),
    createCapsule: async () => ({ id: 'capsule-1', recipientToken: 'token', recipientId: 'recipient' }),
    media: { list: async () => ({ data: [] }) },
  },
}));
vi.mock('@tc/crypto/v2', () => ({
  RAW_KEY_OVERHEAD: 28,
  newGuestCapsuleKey: () => ({ record: {} }),
  restoreGuestCapsuleKey: () => new Uint8Array(32),
  buildSealedLetter: vi.fn(),
  buildShareLink: vi.fn(),
  encryptAttachment: vi.fn(),
}));
const encloseMedia = vi.fn();
vi.mock('../media-upload', () => ({ encloseMedia: () => encloseMedia(), randomIdempotencyKey: () => 'key' }));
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
