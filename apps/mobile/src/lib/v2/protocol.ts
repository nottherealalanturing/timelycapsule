/**
 * What the server says it accepts, so the app offers only what will work. Nothing is assumed when the answer cannot
 * be had. The server enforces the same rules; this is for the wording.
 */
import type { ProtocolState } from '@tc/contracts';
import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, systemApi } from '../api-client';

export type ServerProtocol = ProtocolState | { protocol: null; v2: false; creationPaused: false };

export async function fetchProtocol(): Promise<ServerProtocol> {
  try {
    return await systemApi.protocol();
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 404) return { protocol: null, v2: false, creationPaused: false };
    throw err;
  }
}

/** Why nothing new can be made right now, in words, or null when it can. */
export function creationBlocker(state: ServerProtocol | undefined): string | null {
  if (!state) return 'We can’t confirm that the server is ready. Check your connection and try again.';
  if (!state.v2) return 'Creating is not available yet while TimelyCapsule is being updated. Nothing is lost.';
  if (state.creationPaused) return 'Creating is paused for a short update. Nothing is lost; please try again soon.';
  return null;
}

/** `blocker` is undefined while the first answer is awaited, so nothing flashes. */
export function useCreationBlocker(): { blocker: string | null | undefined; refresh: () => void } {
  const [blocker, setBlocker] = useState<string | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchProtocol().then(
      (state) => !cancelled && setBlocker(creationBlocker(state)),
      () => !cancelled && setBlocker(creationBlocker(undefined)),
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  return { blocker, refresh };
}
