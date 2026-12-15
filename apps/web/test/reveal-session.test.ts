// The recipient page's decision for one reveal fetch, with the real API client error type.
import { describe, expect, it, vi } from 'vitest';
import type { RevealResponse } from '@tc/contracts';
import { ApiClientError } from '../src/lib/api-client';
import { loadIdentityProof, saveIdentityProof, type ProofStorage } from '../src/lib/identity-proof-store';
import { isIdentityProofRequired, loadReveal, type RevealGet } from '../src/lib/reveal-session';
import { FAKE } from './helpers/secrets';

function memory(): ProofStorage & { size(): number } {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    size: () => m.size,
  };
}

const LINK = FAKE.recipientToken;
const PROOF = FAKE.identityGate;
const unlocked = { status: 'unlocked' } as unknown as RevealResponse;
const identity403 = () => new ApiClientError('seal_not_satisfied', "The identity seal hasn't been satisfied yet", 403, { sealType: 'identity' });
const place403 = () => new ApiClientError('seal_not_satisfied', "The place seal hasn't been satisfied yet", 403, { sealType: 'place' });
const notFound = () => new ApiClientError('not_found', 'Capsule not found', 404);
const rejects = (e: unknown): RevealGet => vi.fn(async () => { throw e; });

describe('loadReveal', () => {
  it('verification, then a refresh: the restored proof is sent and the capsule opens', async () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, Date.now(), tab); // verified before the refresh
    const restored = loadIdentityProof(LINK, Date.now(), tab); // after the refresh
    const get = vi.fn<RevealGet>(async () => unlocked);
    const out = await loadReveal(LINK, { identityGate: restored ?? undefined }, get, tab);
    expect(out).toEqual({ kind: 'loaded', response: unlocked });
    expect(get).toHaveBeenCalledWith(LINK, { identityGate: PROOF });
  });

  it('a missing proof on an open capsule (403 identity) shows the verification prompt, not the not-found page', async () => {
    const out = await loadReveal(LINK, {}, rejects(identity403()), memory());
    expect(out).toEqual({ kind: 'identity-needed' });
  });

  it('a proof the server refuses is removed so it is never sent again', async () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, Date.now(), tab);
    const out = await loadReveal(LINK, { identityGate: PROOF }, rejects(identity403()), tab);
    expect(out).toEqual({ kind: 'identity-needed' });
    expect(tab.size()).toBe(0);
    expect(loadIdentityProof(LINK, Date.now(), tab)).toBeNull();
  });

  it('a genuinely unknown or incomplete link (404) is still not-found, and clears any stored proof', async () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, Date.now(), tab);
    const out = await loadReveal('SHORT', {}, rejects(notFound()), tab);
    expect(out).toEqual({ kind: 'not-found' });
    expect(tab.size()).toBe(0);
  });

  it('403 for another seal (place) keeps the existing not-found behaviour and does not ask for an identity code', async () => {
    expect(isIdentityProofRequired(place403())).toBe(false);
    expect(await loadReveal(LINK, {}, rejects(place403()), memory())).toEqual({ kind: 'not-found' });
  });

  it('a 403 with other codes, or without details, is not an identity prompt', () => {
    expect(isIdentityProofRequired(new ApiClientError('forbidden', 'no', 403, { sealType: 'identity' }))).toBe(false);
    expect(isIdentityProofRequired(new ApiClientError('seal_not_satisfied', 'no', 403))).toBe(false);
    expect(isIdentityProofRequired(new ApiClientError('seal_not_satisfied', 'no', 400, { sealType: 'identity' }))).toBe(false);
    expect(isIdentityProofRequired(new Error('seal_not_satisfied'))).toBe(false);
    expect(isIdentityProofRequired(null)).toBe(false);
  });

  it('rate limiting keeps its own page and keeps a good proof', async () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, Date.now(), tab);
    const out = await loadReveal(LINK, { identityGate: PROOF }, rejects(new ApiClientError('rate_limited', 'slow', 429)), tab);
    expect(out).toEqual({ kind: 'rate-limited' });
    expect(tab.size()).toBe(1);
  });

  it.each([0, 503])('no answer or a server fault (%i) is unreachable, and keeps a good proof', async (status) => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, Date.now(), tab);
    const out = await loadReveal(LINK, { identityGate: PROOF }, rejects(new ApiClientError('internal_error', 'no answer', status)), tab);
    expect(out).toEqual({ kind: 'unreachable' });
    expect(tab.size()).toBe(1);
  });

  it('a network failure is not-found as before and does not discard a good proof', async () => {
    const tab = memory();
    saveIdentityProof(LINK, PROOF, Date.now(), tab);
    expect(await loadReveal(LINK, { identityGate: PROOF }, rejects(new TypeError('Failed to fetch')), tab)).toEqual({ kind: 'not-found' });
    expect(tab.size()).toBe(1);
  });

  it('outcomes and errors never carry the link token, the proof or a key', async () => {
    const outs = await Promise.all([
      loadReveal(LINK, { identityGate: PROOF }, rejects(identity403()), memory()),
      loadReveal(LINK, { identityGate: PROOF }, rejects(notFound()), memory()),
      loadReveal(LINK, { identityGate: PROOF }, rejects(new ApiClientError('rate_limited', 'slow', 429)), memory()),
    ]);
    const text = JSON.stringify(outs) + identity403().message + notFound().message;
    for (const secret of [LINK, PROOF, FAKE.capsuleKey]) expect(text).not.toContain(secret);
  });

  it('does not log, warn or report anything while handling failures', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    try {
      await loadReveal(LINK, { identityGate: PROOF }, rejects(identity403()), memory());
      await loadReveal(LINK, { identityGate: PROOF }, rejects(notFound()), memory());
      for (const s of spies) expect(s).not.toHaveBeenCalled();
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });
});
