import { readFileSync } from 'node:fs';
import {
  decodeCapsuleKeyFromLink,
  generateCapsuleKey,
  generateMasterKey,
  wrapCapsuleKeyForOwner,
  wrapMasterKeyWithPassword,
} from '@tc/crypto';
import { describe, expect, it, vi } from 'vitest';
import { canReplaceLink, recoverRecipientLink, WrongPasswordError } from '../src/lib/link-recovery';

async function fixture() {
  const masterKey = generateMasterKey();
  const capsuleKey = generateCapsuleKey();
  return {
    capsuleKey: new Uint8Array(capsuleKey),
    masterKeyWrap: await wrapMasterKeyWithPassword(masterKey, 'right password'),
    ownerKeyWrap: await wrapCapsuleKeyForOwner(capsuleKey, masterKey),
  };
}

describe('recoverRecipientLink', () => {
  it('builds a link whose fragment decrypts to the capsule key, from the new token only', async () => {
    const f = await fixture();
    const requestNewToken = vi.fn(async () => 'NEWTOKEN234567ABCDEFGHIJK');
    const link = await recoverRecipientLink({
      masterKeyWrap: f.masterKeyWrap,
      password: 'right password',
      ownerKeyWrap: f.ownerKeyWrap,
      origin: 'https://app.example',
      requestNewToken,
    });
    expect(requestNewToken).toHaveBeenCalledTimes(1);
    expect(requestNewToken).toHaveBeenCalledWith();
    const url = new URL(link);
    expect(url.pathname).toBe('/c/NEWTOKEN234567ABCDEFGHIJK');
    expect(Array.from(decodeCapsuleKeyFromLink(url.hash.slice(1)))).toEqual(Array.from(f.capsuleKey));
  });

  it('a wrong password fails before any request goes out', async () => {
    const f = await fixture();
    const requestNewToken = vi.fn(async () => 'X');
    await expect(
      recoverRecipientLink({
        masterKeyWrap: f.masterKeyWrap,
        password: 'wrong password',
        ownerKeyWrap: f.ownerKeyWrap,
        origin: 'https://app.example',
        requestNewToken,
      }),
    ).rejects.toBeInstanceOf(WrongPasswordError);
    expect(requestNewToken).not.toHaveBeenCalled();
  });

  it('does not touch fetch, storage or beacons itself, and gives no key to the request callback', async () => {
    const f = await fixture();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const store = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal('localStorage', store);
    vi.stubGlobal('sessionStorage', store);
    const seen: unknown[] = [];
    await recoverRecipientLink({
      masterKeyWrap: f.masterKeyWrap,
      password: 'right password',
      ownerKeyWrap: f.ownerKeyWrap,
      origin: 'https://app.example',
      requestNewToken: async (...args: unknown[]) => {
        seen.push(...args);
        return 'TOKEN';
      },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(store.setItem).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe('canReplaceLink', () => {
  const sealed = { state: 'sealed', ownerKeyWrap: 'w' };
  const fresh = { status: 'invited', firstOpenedAt: null };
  it('allows a sealed capsule and a recipient who has not opened', () => {
    expect(canReplaceLink(sealed, fresh)).toBe(true);
    expect(canReplaceLink(sealed, { status: 'viewed_locked', firstOpenedAt: null })).toBe(true);
  });
  it('refuses opened, blocked, unsealed, or a capsule with no owner key', () => {
    expect(canReplaceLink(sealed, { status: 'opened', firstOpenedAt: null })).toBe(false);
    expect(canReplaceLink(sealed, { status: 'viewed_locked', firstOpenedAt: '2026-01-01' })).toBe(false);
    expect(canReplaceLink(sealed, { status: 'blocked_suppressed', firstOpenedAt: null })).toBe(false);
    expect(canReplaceLink({ state: 'draft', ownerKeyWrap: 'w' }, fresh)).toBe(false);
    expect(canReplaceLink({ state: 'unlocked', ownerKeyWrap: 'w' }, fresh)).toBe(false);
    expect(canReplaceLink({ state: 'sealed', ownerKeyWrap: null }, fresh)).toBe(false);
  });
});

describe('recovery code guard', () => {
  it('carries no storage, logging, telemetry, or direct network call; only the api-client newLink', () => {
    const banned = [/\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /localStorage/, /sessionStorage/, /\btrack\s*\(/, /analytics/, /console\./, /posthog/i, /sentry/i];
    for (const file of ['../src/lib/link-recovery.ts', '../src/components/capsule/ReplacementLink.tsx']) {
      const code = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      for (const b of banned) expect(code, `${file} must not match ${b}`).not.toMatch(b);
    }
    const lib = readFileSync(new URL('../src/lib/link-recovery.ts', import.meta.url), 'utf8');
    expect(lib).not.toMatch(/api-client/);
    const comp = readFileSync(new URL('../src/components/capsule/ReplacementLink.tsx', import.meta.url), 'utf8');
    expect(comp.match(/recipientsApi\.\w+/g)).toEqual(['recipientsApi.newLink']);
  });
});
