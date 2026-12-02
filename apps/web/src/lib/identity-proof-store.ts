// Keeps a recipient's identity proof across a page refresh, in this browser tab only.
//
// The proof is the short-lived gate token the API issues after the emailed code is
// accepted (`/r/:token/verify`). The server keeps no row for it and accepts it for one
// hour, bound to one recipient and one seal. The page used to hold it in React state only,
// so a refresh lost it and the recipient had to start again.
//
// Rules this module enforces:
//   - sessionStorage only (one tab, gone when the tab closes). Never localStorage,
//     IndexedDB or cookies, and never written to the page URL, history or analytics. If
//     sessionStorage is unavailable (private modes, blocked storage) nothing is persisted and
//     everything still works in memory.
//   - Storage is separate from transport. Today the API contract carries the proof to the server
//     as the `identityGate` QUERY parameter of `GET /v1/r/:token` (web and mobile alike), so it
//     appears in the request URL and in access logs for its one-hour life. Moving it to a header
//     is an API change tracked separately; this module does not change the transport.
//   - Never reused after it expires. The client allows a little less than the server's hour
//     (the clock starts when the page stored it, which is after the server issued it), so
//     a stored proof is never presented after the server would refuse it.
//   - Scoped to one recipient link. The scope tag is a 32-bit FNV-1a of the link token. It
//     cannot recover the token and only stops a proof from one link being sent with another.
//   - This is a convenience, not an authorization: the server verifies every proof.

export const IDENTITY_PROOF_KEY = 'tc-identity-proof';
/** The server accepts a proof for 60 minutes from issue; the client stops using it at 55. */
export const IDENTITY_PROOF_TTL_MS = 55 * 60 * 1000;

export interface ProofStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface StoredProof {
  v: 1;
  scope: string;
  proof: string;
  storedAt: number;
}

/** The current tab's sessionStorage, or null when it does not exist or access throws. */
export function tabStorage(): ProofStorage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function scopeOf(linkToken: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < linkToken.length; i++) {
    h ^= linkToken.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function clearIdentityProof(storage: ProofStorage | null = tabStorage()): void {
  try {
    storage?.removeItem(IDENTITY_PROOF_KEY);
  } catch {
    /* nothing stored that we could reach */
  }
}

export function saveIdentityProof(
  linkToken: string,
  proof: string,
  now: number = Date.now(),
  storage: ProofStorage | null = tabStorage(),
): void {
  if (!storage || !linkToken || !proof) return;
  const record: StoredProof = { v: 1, scope: scopeOf(linkToken), proof, storedAt: now };
  try {
    storage.setItem(IDENTITY_PROOF_KEY, JSON.stringify(record));
  } catch {
    /* quota or blocked: the proof simply stays in memory */
  }
}

/** The stored proof for this link if it is still usable; otherwise removes whatever is stored and returns null. */
export function loadIdentityProof(
  linkToken: string,
  now: number = Date.now(),
  storage: ProofStorage | null = tabStorage(),
): string | null {
  if (!storage || !linkToken) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(IDENTITY_PROOF_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;

  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch {
    clearIdentityProof(storage);
    return null;
  }
  const r = record as Partial<StoredProof> | null;
  const valid =
    r !== null &&
    typeof r === 'object' &&
    r.v === 1 &&
    typeof r.proof === 'string' &&
    r.proof.length > 0 &&
    typeof r.scope === 'string' &&
    typeof r.storedAt === 'number' &&
    Number.isFinite(r.storedAt);
  if (!valid) {
    clearIdentityProof(storage);
    return null;
  }
  // A clock set back would make an old proof look young; a stored time in the future is not trusted.
  const age = now - r.storedAt!;
  if (age < 0 || age >= IDENTITY_PROOF_TTL_MS || r.scope !== scopeOf(linkToken)) {
    clearIdentityProof(storage);
    return null;
  }
  return r.proof!;
}
