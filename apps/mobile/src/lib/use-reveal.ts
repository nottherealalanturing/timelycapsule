import type { RevealResponse } from '@tc/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError, revealApi } from './api-client';

export type RevealFetchState =
  | { status: 'loading' }
  | { status: 'not-found' }
  /** No answer, or a server fault: says nothing about the link, so it offers a retry. */
  | { status: 'unreachable' }
  | { status: 'rate-limited' }
  /** Opened, but the API releases nothing until this recipient passes the gate (403 `seal_not_satisfied`). */
  | { status: 'gate-needed'; sealType: 'identity' | 'place' }
  | { status: 'ready'; data: RevealResponse };

/**
 * PHASE-5.1's own data-fetching hook for `GET /r/:token` — same
 * screen-local-fetch shape as `use-capsule-detail.ts` (no React Query
 * anywhere in this app), widened for the two things the reveal page needs
 * that a plain capsule fetch doesn't: gate tokens that must re-trigger a
 * fetch when they change (mirrors `apps/web/src/app/(reveal)/c/[token]/
 * page.tsx`'s own `[placeGate, identityGate]` effect dependency), and a
 * masked-404-vs-rate-limited distinction the server's own response status
 * carries (429 vs. every other refusal, which `findRecipientOrThrow`
 * masks as a plain 404 by design — see `apps/api/src/modules/reveal/
 * service.ts`'s own comment on why a suppressed/nonexistent token must be
 * indistinguishable from any other failure). A network failure or a 5xx is
 * reported as unreachable, as on the web.
 *
 * `loading` is derived, not set synchronously inside the effect (a
 * synchronous `setState` at the top of an effect body cascades renders,
 * flagged by this project's eslint react-hooks rules) — `result` only ever
 * changes from an async continuation (`.then`/`.catch`), and the rendered
 * state is "loading" whenever the last resolved key doesn't match the
 * current one.
 */
function isWaiting(result: { token: string; state: RevealFetchState } | null, token: string): boolean {
  return result?.token === token && result.state.status === 'ready' && result.state.data.status === 'locked';
}

function failureState(err: unknown): RevealFetchState {
  if (!(err instanceof ApiClientError)) return { status: 'not-found' };
  if (err.status === 429) return { status: 'rate-limited' };
  if (err.status === 0 || err.status >= 500) return { status: 'unreachable' };
  if (err.code === 'seal_not_satisfied') {
    const sealType = (err.details as { sealType?: unknown } | undefined)?.sealType;
    if (sealType === 'identity' || sealType === 'place') return { status: 'gate-needed', sealType };
  }
  return { status: 'not-found' };
}

export function useReveal(
  token: string,
  gates: { placeGate: string | null; identityGate: string | null },
): { state: RevealFetchState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const key = `${token}|${gates.placeGate ?? ''}|${gates.identityGate ?? ''}|${attempt}`;
  const [result, setResult] = useState<{ key: string; token: string; state: RevealFetchState } | null>(null);

  useEffect(() => {
    let cancelled = false;
    revealApi
      .get(token, { placeGate: gates.placeGate ?? undefined, identityGate: gates.identityGate ?? undefined })
      .then((data) => {
        if (!cancelled) setResult({ key, token, state: { status: 'ready', data } });
      })
      .catch((err) => {
        if (cancelled) return;
        // A re-check the server cannot answer (offline, or down mid-deploy) must not turn a waiting capsule into "no capsule".
        const unreachable = err instanceof ApiClientError && (err.status === 0 || err.status >= 500);
        setResult((previous) =>
          unreachable && isWaiting(previous, token) ? { ...previous!, key } : { key, token, state: failureState(err) },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [key, token, gates.placeGate, gates.identityGate]);

  // The waiting screen stays up while it is re-checked, so a re-check does not flash "loading".
  const state: RevealFetchState =
    result && (result.key === key || isWaiting(result, token)) ? result.state : { status: 'loading' };
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { state, retry };
}

/** The scheduler unlocks a little after the release time (it ticks every 30s), so one check is not enough. */
const DUE_RECHECK_MS = 10_000;
// An unlock more than ~24 days out would overflow a 32-bit `setTimeout` delay.
const MAX_TIMEOUT_MS = 2_147_000_000;

/**
 * At T-0 the screen flips live into the unlocked state without the recipient
 * reopening it: check just after `unlockAt`, then keep checking while the
 * capsule is still reported locked. `onUnlock` is captured in a ref kept
 * current by its own effect (not assigned during render, which this project's
 * eslint rules forbid) so the timers always call the latest callback.
 */
export function useUnlockTimer(unlockAt: string | null, onUnlock: () => void): void {
  const onUnlockRef = useRef(onUnlock);
  useEffect(() => {
    onUnlockRef.current = onUnlock;
  });

  useEffect(() => {
    if (!unlockAt) return;
    const ms = new Date(unlockAt).getTime() - Date.now();
    let interval: ReturnType<typeof setInterval> | undefined;
    const startChecking = () => {
      interval = setInterval(() => onUnlockRef.current(), DUE_RECHECK_MS);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (ms <= 0) {
      startChecking();
    } else {
      timer = setTimeout(() => {
        onUnlockRef.current();
        if (ms + 1000 <= MAX_TIMEOUT_MS) startChecking();
      }, Math.min(ms + 1000, MAX_TIMEOUT_MS));
    }
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [unlockAt]);
}
