import type { Capsule, Recipient } from '@tc/contracts';
import { toBase64Url } from '@tc/crypto';
import { encryptLetter, openCapsuleKey, newCapsuleKey, type UnlockedKeys } from '@tc/crypto/v2';
import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOwnerKeys, readLetter } from '../test-support/v2';
import { textToEnvelope } from './letter-envelope';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const secureStore = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (key: string) => secureStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void secureStore.set(key, value),
  deleteItemAsync: async (key: string) => void secureStore.delete(key),
}));

const get = vi.fn();
const patchFn = vi.fn();
const recipientsFn = vi.fn();
const mediaFn = vi.fn();
const sealFn = vi.fn();
vi.mock('./api-client', async () => {
  const actual = await vi.importActual<typeof import('./api-client')>('./api-client');
  return {
    ...actual,
    capsulesApi: {
      get: (...args: unknown[]) => get(...args),
      patch: (...args: unknown[]) => patchFn(...args),
      recipients: (...args: unknown[]) => recipientsFn(...args),
      media: (...args: unknown[]) => mediaFn(...args),
      seal: (...args: unknown[]) => sealFn(...args),
    },
    mediaApi: { view: vi.fn() },
  };
});

let mockKeys: UnlockedKeys | { kind: 'legacy'; userId: string; masterKey: Uint8Array } | null = null;
vi.mock('./keys-context', () => ({ useKeys: () => ({ keys: mockKeys }) }));

const saveLocalDraftFn = vi.fn();
const loadLocalDraftFn = vi.fn();
const deleteLocalDraftFn = vi.fn();
vi.mock('./local-draft-store', () => ({
  saveLocalDraft: (...args: unknown[]) => saveLocalDraftFn(...args),
  loadLocalDraft: (...args: unknown[]) => loadLocalDraftFn(...args),
  deleteLocalDraft: (...args: unknown[]) => deleteLocalDraftFn(...args),
}));

const { useCapsuleCompose } = await import('./use-capsule-compose');
const { ApiClientError } = await import('./api-client');

const ID = '11111111-1111-1111-1111-111111111111';

function capsuleFixture(overrides: Partial<Capsule> = {}): Capsule {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    publicId: 'pub-1',
    type: 'personal',
    state: 'draft',
    title: null,
    cover: null,
    teaser: null,
    contentDocEnc: null,
    ownerKeyWrap: null,
    passphraseHint: null,
    sizeBytes: 0,
    unlockMode: 'absolute',
    unlockAt: null,
    unlockLocal: null,
    sealDeadlineAt: null,
    sealedAt: null,
    extendedOnce: false,
    seals: [],
    allowDownload: true,
    recipientsVisible: true,
    announceOnSeal: false,
    requireRecipientVerification: false,
    replyPrompt: null,
    location: null,
    expiresAfter: null,
    expiryStrict: false,
    expiredAt: null,
    archivedAt: null,
    mediaRetentionUntil: null,
    trashedAt: null,
    purgeAfter: null,
    withdrawnAt: null,
    legacyConfig: null,
    recurrence: null,
    breakGlass: 'disabled',
    isFavorite: false,
    tagIds: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function recipientFixture(overrides: Partial<Recipient> = {}): Recipient {
  return {
    id: '22222222-2222-2222-2222-222222222222',
    capsuleId: '11111111-1111-1111-1111-111111111111',
    userId: null,
    email: 'amara@example.com',
    phone: null,
    displayName: null,
    status: 'added',
    firstOpenedAt: null,
    lastViewedAt: null,
    resolvedUnlockAt: null,
    verificationRequired: null,
    verifiedAt: null,
    isFallback: null,
    fallbackAfter: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function Harness({ id, onReady }: { id: string; onReady: (v: ReturnType<typeof useCapsuleCompose>) => void }) {
  const value = useCapsuleCompose(id);
  onReady(value);
  return null;
}

async function render(id = '11111111-1111-1111-1111-111111111111') {
  let latest!: ReturnType<typeof useCapsuleCompose>;
  await act(async () => {
    TestRenderer.create(<Harness id={id} onReady={(v) => (latest = v)} />);
  });
  // The bootstrap effect is a multi-hop async chain (get -> resolve/generate
  // key -> maybe decrypt -> maybe patch) — drive it to completion here
  // rather than in every call site.
  await flush(0);
  return {
    get current() {
      return latest;
    },
    act: async (fn: () => unknown) => {
      await act(async () => {
        await fn();
      });
    },
  };
}

// Captured before any `vi.useFakeTimers()` call replaces the global —
// invoking the real, un-faked timer directly (see `flush` below) rather
// than toggling `useRealTimers()`/`useFakeTimers()` mid-test, which would
// tear down and recreate the fake clock and lose a debounce timer's
// already-elapsed progress along with it.
const realSetTimeout = globalThis.setTimeout;

/**
 * Flushes real async work (crypto, fetch mocks) alongside fake-timer-driven
 * callbacks. The requested `ms` is advanced exactly once under fake timers —
 * debounce-timing tests depend on that being precise — then one short
 * genuine wait, via the real `setTimeout` captured above: real
 * `crypto.subtle` calls run on Node's own thread pool and complete on real
 * wall-clock time, which no amount of synchronously-resolving fake-timer
 * advancement can force to happen faster (confirmed the hard way — looping
 * `advanceTimersByTimeAsync(0)` up to 30 times still left this flaky under
 * full-suite parallel load). Matches `capsule-detail.test.tsx`'s own
 * real-timer-based flush for the same underlying reason — that file just
 * never needed fake timers otherwise.
 */
async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    await new Promise((resolve) => realSetTimeout(resolve, 20));
  });
}

let owner: UnlockedKeys;
/** The server's row, changed only by what the hook sends. */
let row: Capsule;

beforeAll(async () => {
  owner = await makeOwnerKeys();
});

beforeEach(() => {
  vi.useFakeTimers();
  secureStore.clear();
  mockKeys = owner;
  row = capsuleFixture();
  get.mockReset().mockImplementation(async () => ({ capsule: row }));
  patchFn.mockReset().mockImplementation(async (_id: string, fields: Partial<Capsule> & { baseContentSha256?: string | null }) => {
    const { baseContentSha256: _base, ...stored } = fields;
    row = { ...row, ...stored };
    return { capsule: row };
  });
  recipientsFn.mockReset().mockResolvedValue({ data: [] });
  mediaFn.mockReset().mockResolvedValue({ data: [] });
  sealFn.mockReset().mockImplementation(async () => ({ capsule: { ...row, state: 'sealed' } }));
  saveLocalDraftFn.mockReset().mockResolvedValue(undefined);
  loadLocalDraftFn.mockReset().mockResolvedValue({ status: 'none' });
  deleteLocalDraftFn.mockReset().mockResolvedValue(undefined);
});

afterEach(() => vi.useRealTimers());

type Handle = Awaited<ReturnType<typeof render>>;
const ready = (h: Handle) => {
  const state = h.current.state;
  if (state.status !== 'ready') throw new Error(`not ready: ${state.status}`);
  return state;
};
const stored = () => readLetter(owner, ID, row.ownerKeyWrap!, row.contentDocEnc!);
const type = async (h: Handle, text: string) => {
  await h.act(() => h.current.setText(text));
  await flush(3000);
  await flush(0);
};
const contentPatches = () => patchFn.mock.calls.filter((c) => c[1].contentDocEnc);

describe('useCapsuleCompose', () => {
  it('starts loading, then makes a capsule key once and stores it wrapped', async () => {
    const h = await render();
    expect(ready(h).capsule.ownerKeyWrap).toBe(row.ownerKeyWrap);
    expect(patchFn).toHaveBeenCalledTimes(1);
    await expect(openCapsuleKey(owner, ID, row.ownerKeyWrap!)).resolves.toHaveLength(32);
  });

  it('opens an existing capsule and its letter without writing anything', async () => {
    const made = await newCapsuleKey(owner, ID);
    const written = await encryptLetter(made.capsuleKey, ID, textToEnvelope('Already here'), null);
    row = capsuleFixture({ ownerKeyWrap: made.ownerKeyWrap, contentDocEnc: written.contentDocEnc });
    recipientsFn.mockResolvedValue({ data: [recipientFixture()] });
    const h = await render();
    expect(ready(h).envelope).toMatchObject(textToEnvelope('Already here'));
    expect(ready(h).recipients).toHaveLength(1);
    expect(patchFn).not.toHaveBeenCalled();
  });

  it('shows an error, with retry, when the fetch fails or the wrap is not this account’s', async () => {
    get.mockRejectedValueOnce(new Error('network down'));
    const h = await render();
    expect(h.current.state.status).toBe('error');
    await h.act(() => h.current.retry());
    await flush(0);
    expect(h.current.state.status).toBe('ready');

    row = capsuleFixture({ ownerKeyWrap: toBase64Url(new Uint8Array(61)) });
    expect((await render()).current.state.status).toBe('error');
  });

  it('is read-only for an account on the older format', async () => {
    mockKeys = { kind: 'legacy', userId: 'acct', masterKey: new Uint8Array(32) };
    const h = await render();
    await flush(0);
    expect(h.current.state.status).toBe('read-only');
    expect(patchFn).not.toHaveBeenCalled();
  });

  it('saves about 3 s after typing stops, one save for a burst, each naming the version it replaces', async () => {
    const h = await render();
    await h.act(() => h.current.setText('a'));
    await flush(1000);
    await h.act(() => h.current.setText('ab'));
    await flush(2999);
    expect(contentPatches()).toHaveLength(0);
    await flush(1);
    await flush(0);
    expect(contentPatches()).toHaveLength(1);
    expect(contentPatches()[0]![1].baseContentSha256).toBeNull();
    expect((await stored()).envelope).toMatchObject(textToEnvelope('ab'));

    await type(h, 'café\n\n日本語 🎉');
    expect(contentPatches()[1]![1].baseContentSha256).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await stored()).envelope).toMatchObject(textToEnvelope('café\n\n日本語 🎉'));
    expect(h.current.autosaveStatus).toBe('saved');
  });

  it('refuses an older letter than this phone has seen, until the person accepts it', async () => {
    const h = await render();
    await type(h, 'first');
    const older = row.contentDocEnc;
    await type(h, 'second');
    row = { ...row, contentDocEnc: older };

    const again = await render();
    expect(again.current.state.status).toBe('stale');
    await again.act(() => again.current.acceptServerVersion());
    await flush(0);
    await flush(0);
    expect(ready(again).envelope).toMatchObject(textToEnvelope('first'));
  });

  it('recognises its own write when the reply to it was lost', async () => {
    const h = await render();
    patchFn.mockImplementationOnce(async (_id: string, fields: Partial<Capsule>) => {
      row = { ...row, contentDocEnc: fields.contentDocEnc! };
      throw new ApiClientError('stale_write', 'changed', 409);
    });
    await type(h, 'kept');
    expect(h.current.autosaveStatus).toBe('saved');
  });

  it('states a refusal, keeps the local copy, and recovers on the next edit', async () => {
    const h = await render();
    patchFn.mockRejectedValueOnce(new ApiClientError('capsule_sealed', 'sealed', 409));
    await type(h, 'one');
    expect(h.current.autosaveStatus).toBe('rejected');
    expect(h.current.saveMessage).toContain('already been sealed');
    expect(deleteLocalDraftFn).not.toHaveBeenCalled();

    patchFn.mockRejectedValueOnce(new Error('network down'));
    await type(h, 'two');
    expect(h.current.autosaveStatus).toBe('error');

    await type(h, 'three');
    expect(h.current.autosaveStatus).toBe('saved');
    expect(deleteLocalDraftFn).toHaveBeenCalledWith(ID);
  });

  it('writes a local copy on every edit, and a failure there never interrupts', async () => {
    const h = await render();
    saveLocalDraftFn.mockRejectedValue(new Error('disk full'));
    await h.act(() => h.current.setText('typed'));
    expect(saveLocalDraftFn).toHaveBeenCalledWith(owner, ID, { envelope: expect.anything(), files: {} });
    expect(ready(h).envelope).toMatchObject(textToEnvelope('typed'));
  });

  it('prefers an unsent local copy to the server’s, and sends it', async () => {
    loadLocalDraftFn.mockResolvedValue({ status: 'found', draft: { envelope: textToEnvelope('unsent'), files: {} } });
    const h = await render();
    expect(ready(h).envelope).toMatchObject(textToEnvelope('unsent'));
    await flush(3000);
    await flush(0);
    expect((await stored()).envelope).toMatchObject(textToEnvelope('unsent'));
  });

  it('falls back to the server’s letter when the local copy cannot be read', async () => {
    loadLocalDraftFn.mockRejectedValue(new Error('sqlite'));
    expect((await render()).current.state.status).toBe('ready');
  });

  it('seals the latest text, naming the letter it seals by hash', async () => {
    const h = await render();
    await h.act(() => h.current.setText('for later'));
    await h.act(() => h.current.seal('idem-1'));
    const [id, hash, key] = sealFn.mock.calls[0]!;
    expect([id, key]).toEqual([ID, 'idem-1']);
    expect(hash).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await stored()).envelope.doc).toEqual(textToEnvelope('for later').doc);
  });

  it('will not seal while a file is still arriving', async () => {
    const h = await render();
    mediaFn.mockResolvedValue({ data: [{ id: 'aaaaaaaa-0000-4000-8000-000000000001', status: 'processing', position: 0 }] });
    await expect(h.current.seal('idem-1')).rejects.toMatchObject({ code: 'upload_incomplete' });
    expect(sealFn).not.toHaveBeenCalled();
  });

  it('never logs a key, the letter or the ciphertext', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const h = await render();
    await type(h, 'sensitive');
    await h.act(() => h.current.seal('idem-1'));
    for (const spy of spies) {
      // The test renderer warns about its own deprecation; nothing else may be written.
      expect(spy.mock.calls.filter((c) => !String(c[0]).startsWith('react-test-renderer is deprecated'))).toEqual([]);
      spy.mockRestore();
    }
  });
});
