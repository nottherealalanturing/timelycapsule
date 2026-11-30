/**
 * Refreshing the session, with the one distinction that matters: a server that
 * says "this session is over" versus a server that could not answer. Only the
 * first may sign anyone out.
 */
import { RefreshResponseSchema } from '@tc/contracts';
import { clearTokens, getTokens, setTokens } from './token-store';

export type RefreshOutcome =
  /** New tokens are stored (by this tab or another one). */
  | 'refreshed'
  /** The session is definitively over; tokens have been cleared. */
  | 'rejected'
  /** Offline, rate limited or a server fault: tokens are kept. */
  | 'unavailable';

/** The statuses with which the refresh endpoint refuses a token for good. */
const DEFINITIVE = new Set([400, 401, 403]);

async function refreshOnce(apiUrl: string): Promise<RefreshOutcome> {
  const tokens = getTokens();
  if (!tokens) return 'rejected';
  // Refresh tokens rotate, and the store is shared between tabs.
  const replacedElsewhere = () => {
    const now = getTokens();
    return now !== null && now.refreshToken !== tokens.refreshToken;
  };
  try {
    const res = await fetch(`${apiUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokens.refreshToken }),
    });
    if (res.ok) {
      setTokens(RefreshResponseSchema.parse(await res.json()).tokens);
      return 'refreshed';
    }
    if (!DEFINITIVE.has(res.status)) return 'unavailable';
    if (replacedElsewhere()) return 'refreshed';
    clearTokens();
    return 'rejected';
  } catch {
    // Network failure, or a response that was not what the API sends.
    return replacedElsewhere() ? 'refreshed' : 'unavailable';
  }
}

// A refresh already in flight is shared by concurrent 401s instead of each
// firing its own — avoids racing the rotating-refresh-token endpoint (T-04
// revokes the whole session on reuse of an already-rotated-out token).
let inFlight: Promise<RefreshOutcome> | null = null;

export function refreshSession(apiUrl: string): Promise<RefreshOutcome> {
  inFlight ??= refreshOnce(apiUrl).finally(() => {
    inFlight = null;
  });
  return inFlight;
}
