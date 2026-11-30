import { clearTokens } from './token-store';

function statusOf(err: unknown): number | undefined {
  return typeof err === 'object' && err !== null && 'status' in err ? (err as { status?: number }).status : undefined;
}

/**
 * Loads the signed-in user. Returns null — signed out — only when the server
 * says so: 401 (after a refresh was already tried) or 404 (the account is
 * gone). Anything else is thrown, so the caller keeps the session and retries.
 */
export async function loadSessionUser<U>(getMe: () => Promise<{ user: U }>): Promise<U | null> {
  try {
    return (await getMe()).user;
  } catch (err) {
    const status = statusOf(err);
    if (status === 401 || status === 404) {
      clearTokens();
      return null;
    }
    throw err;
  }
}
