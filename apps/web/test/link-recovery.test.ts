import { generateCapsuleKey } from '@tc/crypto';
import {
  buildShareLink,
  createKeyset,
  newCapsuleKey,
  newNonce,
  openCapsuleKey,
  openRecipientLetter,
  readRecipientLink,
  recipientCapsuleKey,
  buildSealedLetter,
} from '@tc/crypto/v2';
import { describe, expect, it, vi } from 'vitest';
import { canReplaceLink, recoverRecipientLink, WrongPassphraseError } from '../src/lib/link-recovery';
import { registerKeys } from '../src/lib/v2/account-keys';
import { memoryKeys, memoryStore } from './helpers/keys';

const CAPSULE = '2b0c9a3e-1f6d-4c57-9a1e-0c7f4f5b8d21';
const RECIPIENT = 'c1f4b7a2-90de-4f3a-8b6c-2e5d7a9f1034';
const USER = '7d9e1c44-52aa-4e0b-b1a4-9f2a6c3e5b10';
const PASSPHRASE = 'orchid-lantern-42-tide';
const TOKEN = 'NEWTOKEN234567ABCDEFGHIJK';

async function fixture() {
  const keys = memoryKeys(USER);
  const store = memoryStore();
  const made = await createKeyset({ userId: USER, nonce: newNonce() });
  const unlocked = await registerKeys(keys, store, USER, made, PASSPHRASE);
  const { capsuleKey, ownerKeyWrap } = await newCapsuleKey(unlocked, CAPSULE);
  return { keys, store, unlocked, capsuleKey, ownerKeyWrap };
}

const input = (f: Awaited<ReturnType<typeof fixture>>, over: Partial<Parameters<typeof recoverRecipientLink>[0]> = {}) => ({
  userId: USER,
  devicePassphrase: PASSPHRASE,
  store: f.store,
  keys: f.keys,
  capsuleId: CAPSULE,
  recipientId: RECIPIENT,
  ownerKeyWrap: f.ownerKeyWrap,
  linkPassphrase: null,
  origin: 'https://app.example',
  requestNewToken: async () => TOKEN,
  ...over,
});

// Each case derives keys with Argon2id, which takes seconds on a shared CI runner; the 5 s default is too tight.
describe('recoverRecipientLink', { timeout: 60_000 }, () => {
  it('builds a new-format link that opens the capsule, from the new token only', async () => {
    const f = await fixture();
    const requestNewToken = vi.fn(async () => TOKEN);
    const link = await recoverRecipientLink(input(f, { requestNewToken }));
    expect(requestNewToken).toHaveBeenCalledWith();
    const url = new URL(link);
    expect(url.pathname).toBe(`/o/${TOKEN}`);
    const letter = await buildSealedLetter(f.capsuleKey, CAPSULE, { doc: 'hello' }, [], async () => new Uint8Array(), null);
    const parsed = readRecipientLink(url.hash)!;
    const opened = await openRecipientLetter(parsed, await recipientCapsuleKey(parsed, null), letter.contentDocEnc, []);
    expect(opened.letter).toMatchObject({ doc: 'hello' });
    await expect(openCapsuleKey(f.unlocked, CAPSULE, f.ownerKeyWrap)).resolves.toEqual(f.capsuleKey);
  });

  it('a wrong device passphrase or a weak link passphrase fails before any request goes out', async () => {
    const f = await fixture();
    const requestNewToken = vi.fn(async () => TOKEN);
    await expect(recoverRecipientLink(input(f, { devicePassphrase: 'not the passphrase at all', requestNewToken }))).rejects.toBeInstanceOf(
      WrongPassphraseError,
    );
    await expect(
      recoverRecipientLink(input(f, { linkPassphrase: { passphrase: 'short', kind: 2, hint: 'h' }, requestNewToken })),
    ).rejects.toThrow();
    expect(requestNewToken).not.toHaveBeenCalled();
  });

  it('never puts the capsule key in a link built any other way', async () => {
    await expect(
      buildShareLink({ origin: 'https://app.example', token: TOKEN, capsuleKey: generateCapsuleKey(), capsuleId: CAPSULE, recipientId: RECIPIENT, passphrase: null }),
    ).rejects.toThrow();
  });
});

describe('canReplaceLink', () => {
  const capsule = { state: 'sealed', ownerKeyWrap: 'wrap' };
  const recipient = { status: 'pending', firstOpenedAt: null };
  it('only for a sealed capsule with a key, and a recipient who has not opened it', () => {
    expect(canReplaceLink(capsule, recipient)).toBe(true);
    expect(canReplaceLink({ ...capsule, state: 'unlocked' }, recipient)).toBe(false);
    expect(canReplaceLink({ ...capsule, ownerKeyWrap: null }, recipient)).toBe(false);
    expect(canReplaceLink(capsule, { ...recipient, status: 'opened' })).toBe(false);
    expect(canReplaceLink(capsule, { ...recipient, firstOpenedAt: '2026-01-01T00:00:00Z' })).toBe(false);
    expect(canReplaceLink(capsule, { ...recipient, status: 'blocked_suppressed' })).toBe(false);
  });
});
