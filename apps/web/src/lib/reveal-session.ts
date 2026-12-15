import type { RevealResponse } from '@tc/contracts';
import { ApiClientError } from './api-client';
import { clearIdentityProof, type ProofStorage, tabStorage } from './identity-proof-store';

/**
 * What the recipient page should do with one reveal fetch.
 *  - `loaded`: show the response.
 *  - `identity-needed`: the capsule is open but this recipient has not (or no longer) proven who they are.
 *    Show the proof prompt. NOT the not-found page.
 *  - `rate-limited`: too many opens.
 *  - `not-found`: the link is wrong, incomplete or no longer valid, or something else failed.
 */
export type RevealOutcome =
  | { kind: 'loaded'; response: RevealResponse }
  | { kind: 'identity-needed' }
  | { kind: 'rate-limited' }
  /** No answer, or a server fault: says nothing about the link. */
  | { kind: 'unreachable' }
  | { kind: 'not-found' };

export interface RevealGates {
  placeGate?: string;
  identityGate?: string;
}

export type RevealGet = (token: string, gates: RevealGates) => Promise<RevealResponse>;

/** `seal_not_satisfied` carries `details.sealType`; the proof prompt is for the identity seal only. */
export function isIdentityProofRequired(err: unknown): boolean {
  if (!(err instanceof ApiClientError)) return false;
  if (err.status !== 403 || err.code !== 'seal_not_satisfied') return false;
  const sealType = (err.details as { sealType?: unknown } | null | undefined)?.sealType;
  return sealType === 'identity';
}

/**
 * One reveal fetch, classified. Side effect: a stored proof is removed whenever the server
 * refuses it (403 identity) or no longer knows the link (404), so a stale proof is never
 * sent twice. Nothing here logs, reports or rethrows a token, proof or key.
 */
export async function loadReveal(
  token: string,
  gates: RevealGates,
  get: RevealGet,
  storage: ProofStorage | null = tabStorage(),
): Promise<RevealOutcome> {
  try {
    return { kind: 'loaded', response: await get(token, gates) };
  } catch (err) {
    if (isIdentityProofRequired(err)) {
      clearIdentityProof(storage);
      return { kind: 'identity-needed' };
    }
    if (err instanceof ApiClientError && err.status === 429) return { kind: 'rate-limited' };
    if (err instanceof ApiClientError && err.status === 404) clearIdentityProof(storage);
    if (err instanceof ApiClientError && (err.status === 0 || err.status >= 500)) return { kind: 'unreachable' };
    return { kind: 'not-found' };
  }
}
