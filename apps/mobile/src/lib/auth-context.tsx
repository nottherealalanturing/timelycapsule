import { Alert } from 'react-native';
import type { User } from '@tc/contracts';
import { unwrapMasterKeyWithPassword } from '@tc/crypto';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiClientError, authApi } from './api-client';
import { deleteAllLocalDraftsForAccount } from './local-draft-store';
import { useKeys } from './keys-context';
import { clearRecipientTokens } from './recipient-token-store';
import { clearTokens, getTokens, setTokens } from './token-store';

/**
 * Mobile port of apps/web/src/lib/auth-context.tsx's login/logout/hydration
 * logic. Two real differences from web, both forced by the platform:
 *
 *  1. Three explicit hydration states (`unknown`/`authenticated`/
 *     `unauthenticated`) instead of web's `hasTokens: boolean | null` +
 *     react-query `isLoading` combo — there's no react-query here, and an
 *     explicit enum reads clearer than reusing web's two-flag scheme for
 *     the same three real states.
 *  2. `getTokens()`/`setTokens()`/`clearTokens()` are async (SecureStore),
 *     not sync (localStorage) — every call site here awaits them; the
 *     hydration effect below is the mobile equivalent of web's
 *     `setTimeout(() => setHasTokens(...), 0)` deferral, needed here only
 *     because the SecureStore read itself is genuinely async, not to dodge
 *     a setState-in-effect lint rule.
 *
 * The password only signs in. An account on the current format opens its keys with a
 * device passphrase or recovery key (`KeyGate`). An older account's key was protected
 * by its password, so it is opened here, for reading only, as the website does.
 */
export type AuthState = 'unknown' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  authState: AuthState;
  user: User | null;
  login: (input: { email: string; password: string }) => Promise<User>;
  /** A new account on the current format. Its keys are set up next, by `KeyGate`. */
  signup: (input: { email: string; password: string; displayName: string }) => Promise<User>;
  setUser: (user: User) => void;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authState, setAuthState] = useState<AuthState>('unknown');
  const [user, setUser] = useState<User | null>(null);
  const { setKeys, clearKeys } = useKeys();
  const hydrated = useRef(false);

  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    (async () => {
      const tokens = await getTokens();
      if (!tokens) {
        setAuthState('unauthenticated');
        return;
      }
      try {
        const { user: me } = await authApi.getMe();
        setUser(me);
        setAuthState('authenticated');
      } catch (err) {
        // Only a refusal ends the session. With no answer the tokens stay, so the next start restores it.
        if (err instanceof ApiClientError && err.status === 401) await clearTokens();
        setAuthState('unauthenticated');
      }
    })();
  }, []);

  const login = useCallback(
    async (input: { email: string; password: string }) => {
      const { user: loggedInUser, tokens, deletionCancelled } = await authApi.login(input);
      if (deletionCancelled) {
        Alert.alert('Deletion cancelled', 'You asked to delete your account, and signing in has cancelled that. Your account is active again, exactly as you left it.');
      }
      await setTokens(tokens);
      setUser(loggedInUser);
      setAuthState('authenticated');
      clearKeys();
      if (loggedInUser.masterKeyWrap && (loggedInUser.cryptoVersion ?? 'legacy') === 'legacy') {
        try {
          const masterKey = await unwrapMasterKeyWithPassword(loggedInUser.masterKeyWrap, input.password);
          setKeys({ kind: 'legacy', userId: loggedInUser.id, masterKey });
        } catch {
          // Signed in; `KeyGate` asks again.
        }
      }
      return loggedInUser;
    },
    [setKeys, clearKeys],
  );

  const signup = useCallback(
    async (input: { email: string; password: string; displayName: string }) => {
      const { user: created, tokens } = await authApi.signup(input);
      await setTokens(tokens);
      clearKeys();
      setUser(created);
      setAuthState('authenticated');
      return created;
    },
    [clearKeys],
  );

  const logout = useCallback(async () => {
    // Captured before any state clears below — E1.4.4's local encrypted
    // draft wipe is scoped per-account (readiness audit §9: "unconditional
    // wipe of every local draft row for that account"), so it needs the
    // account that's actually logging out, not whatever `user` becomes
    // after this function returns.
    const accountId = user?.id;
    try {
      await authApi.logout();
    } catch {
      // Server-side logout failing (network, already-expired token) must
      // not block clearing local state — a stuck "still logged in" client
      // is worse than a session that lingers server-side until it expires
      // naturally. Matches web's try/finally.
    } finally {
      await clearTokens();
      setUser(null);
      clearKeys();
      setAuthState('unauthenticated');
      // Best effort, same reasoning as above: a failure here must not
      // block logout itself. The device draft-encryption key is
      // deliberately left untouched — see local-draft-key.ts.
      if (accountId) void deleteAllLocalDraftsForAccount(accountId).catch(() => {});
      if (accountId) void clearRecipientTokens(accountId).catch(() => {});
    }
  }, [clearKeys, user]);

  const refreshUser = useCallback(async () => {
    try {
      const { user: me } = await authApi.getMe();
      setUser(me);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        // A forced sign-out (revoked/expired session) is functionally a
        // logout the account didn't choose — same local-draft-wipe
        // obligation as the explicit logout() path above, for the same
        // reason (no lingering plaintext-adjacent residue for an account
        // no longer authenticated on this device).
        const accountId = user?.id;
        await clearTokens();
        setUser(null);
        clearKeys();
        setAuthState('unauthenticated');
        if (accountId) void deleteAllLocalDraftsForAccount(accountId).catch(() => {});
        if (accountId) void clearRecipientTokens(accountId).catch(() => {});
      }
    }
  }, [clearKeys, user]);

  return (
    <AuthContext.Provider value={{ authState, user, login, signup, setUser, logout, refreshUser }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
