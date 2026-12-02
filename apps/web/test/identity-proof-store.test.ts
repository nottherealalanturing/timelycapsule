import { describe, expect, it, vi } from 'vitest';
import {
  clearIdentityProof,
  IDENTITY_PROOF_KEY,
  IDENTITY_PROOF_TTL_MS,
  loadIdentityProof,
  saveIdentityProof,
  tabStorage,
  type ProofStorage,
} from '../src/lib/identity-proof-store';
import { FAKE } from './helpers/secrets';

function memory(): ProofStorage & { dump(): Record<string, string> } {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

const T0 = 1_796_000_000_000;
const LINK = FAKE.recipientToken;
const PROOF = FAKE.identityGate;

describe('identity proof store', () => {
  it('restores a proof after a page refresh in the same tab', () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, T0, tab); // the recipient verified
    // the page reloads: nothing in memory, only the tab's storage remains
    expect(loadIdentityProof(LINK, T0 + 4 * 60_000, tab)).toBe(PROOF);
    expect(loadIdentityProof(LINK, T0 + 4 * 60_000, tab)).toBe(PROOF); // and again on a second refresh
  });

  it('uses the proof until just before its expiry and never after', () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, T0, tab);
    expect(loadIdentityProof(LINK, T0 + IDENTITY_PROOF_TTL_MS - 1, tab)).toBe(PROOF);
    expect(loadIdentityProof(LINK, T0 + IDENTITY_PROOF_TTL_MS, tab)).toBeNull();
  });

  it('keeps the client expiry inside the server’s one hour', () => {
    expect(IDENTITY_PROOF_TTL_MS).toBeLessThan(60 * 60 * 1000);
  });

  it('rejects an expired proof and removes it from storage', () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, T0, tab);
    expect(loadIdentityProof(LINK, T0 + 2 * 60 * 60 * 1000, tab)).toBeNull();
    expect(tab.dump()).toEqual({});
  });

  it('returns nothing, and stores nothing, when there is no proof (the prompt must be shown)', () => {
    const tab = memory();
    expect(loadIdentityProof(LINK, T0, tab)).toBeNull();
    expect(tab.dump()).toEqual({});
  });

  it('does not hand a proof saved for one link to another link, and removes it', () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, T0, tab);
    expect(loadIdentityProof('OTHERTOKEN7ABCDEFGHJKMNPQ23', T0 + 1000, tab)).toBeNull();
    expect(tab.dump()).toEqual({});
  });

  it.each([
    ['not JSON', 'nope{'],
    ['wrong shape', JSON.stringify({ proof: 1 })],
    ['wrong version', JSON.stringify({ v: 2, scope: 'x', proof: PROOF, storedAt: T0 })],
    ['empty proof', JSON.stringify({ v: 1, scope: 'x', proof: '', storedAt: T0 })],
    ['null', 'null'],
  ])('discards a malformed record (%s)', (_name, raw) => {
    const tab = memory();
    tab.setItem(IDENTITY_PROOF_KEY, raw);
    expect(loadIdentityProof(LINK, T0, tab)).toBeNull();
    expect(tab.dump()).toEqual({});
  });

  it('does not trust a stored time in the future (clock moved back)', () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, T0 + 10 * 60_000, tab);
    expect(loadIdentityProof(LINK, T0, tab)).toBeNull();
    expect(tab.dump()).toEqual({});
  });

  it('clearIdentityProof removes it (session ended or link no longer valid)', () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, T0, tab);
    clearIdentityProof(tab);
    expect(loadIdentityProof(LINK, T0, tab)).toBeNull();
  });

  it('stores the proof under one key and never the link token or the capsule key', () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, T0, tab);
    expect(Object.keys(tab.dump())).toEqual([IDENTITY_PROOF_KEY]);
    const stored = tab.dump()[IDENTITY_PROOF_KEY]!;
    expect(stored).not.toContain(LINK);
    expect(stored).not.toContain(FAKE.capsuleKey);
    expect(IDENTITY_PROOF_KEY).not.toContain(LINK);
  });

  it('never throws or persists when storage is missing or blocked', () => {
    const blocked: ProofStorage = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => { throw new Error('SecurityError'); },
    };
    expect(() => saveIdentityProof(LINK, PROOF, T0, blocked)).not.toThrow();
    expect(() => saveIdentityProof(LINK, PROOF, T0, null)).not.toThrow();
    expect(loadIdentityProof(LINK, T0, blocked)).toBeNull();
    expect(loadIdentityProof(LINK, T0, null)).toBeNull();
    expect(() => clearIdentityProof(blocked)).not.toThrow();
    expect(() => clearIdentityProof(null)).not.toThrow();
  });

  describe('browser wiring', () => {
    it('writes to sessionStorage only: never localStorage, IndexedDB or cookies', () => {
      const session = memory();
      const local = memory();
      const cookieSet = vi.fn();
      const idbOpen = vi.fn();
      vi.stubGlobal('window', { sessionStorage: session, localStorage: local });
      vi.stubGlobal('document', { set cookie(v: string) { cookieSet(v); } });
      vi.stubGlobal('indexedDB', { open: idbOpen });
      try {
        expect(tabStorage()).toBe(session);
        saveIdentityProof(LINK, PROOF, T0); // default storage = the tab's
        expect(loadIdentityProof(LINK, T0 + 1000)).toBe(PROOF);
        expect(session.dump()[IDENTITY_PROOF_KEY]).toBeDefined();
        expect(local.dump()).toEqual({});
        expect(cookieSet).not.toHaveBeenCalled();
        expect(idbOpen).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('has no storage when sessionStorage access throws', () => {
      vi.stubGlobal('window', { get sessionStorage(): never { throw new Error('SecurityError'); } });
      try {
        expect(tabStorage()).toBeNull();
        expect(() => saveIdentityProof(LINK, PROOF, T0)).not.toThrow();
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});

describe('reveal page source guard', () => {
  it('the recipient page and its proof code never use localStorage, IndexedDB or cookies', async () => {
    const { readFileSync } = await import('node:fs');
    const files = [
      'src/app/(reveal)/c/[token]/RevealScreen.tsx',
      'src/components/reveal/IdentityGate.tsx',
      'src/lib/identity-proof-store.ts',
      'src/lib/reveal-session.ts',
    ];
    for (const f of files) {
      const code = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(code, f).not.toMatch(/localStorage|indexedDB|document\.cookie/);
    }
  });

  it('the page wires verification through the store and the classifier', async () => {
    const { readFileSync } = await import('node:fs');
    const page = readFileSync('src/app/(reveal)/c/[token]/RevealScreen.tsx', 'utf8');
    expect(page).toContain('saveIdentityProof(');
    expect(page).toContain('loadIdentityProof(');
    expect(page).toContain('loadReveal(');
    expect(page).not.toMatch(/setIdentityGate\(gateToken\)\}/); // no path that skips the store
  });
});
