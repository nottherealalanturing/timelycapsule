'use client';

import type { User } from '@tc/contracts';
import { unwrapMasterKeyWithPassword } from '@tc/crypto';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { track } from './analytics';
import { authApi } from './api-client';
import { useKeys } from './keys-context';
import { loadSessionUser } from './session-user';
import { clearTokens, getTokens, setTokens } from './token-store';
import { accountKind } from './v2/account-kind';
import { isMarkedNewFormat } from './v2/device-store';

const ME_QUERY_KEY = ['me'] as const;

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  /** True while the server cannot be reached to load the account. `loading` stays true too, so no guard redirects. */
  unavailable: boolean;
  /** Creates the account only. Its keys are made next, by `KeyGate`. */
  signup: (input: { email: string; password: string; displayName: string }) => Promise<User>;
  login: (input: { email: string; password: string }) => Promise<User>;
  googleOAuth: (idToken: string) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  setUser: (user: User | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** The sign-in page reads this once, to tell the person their account deletion was cancelled. */
export const DELETION_CANCELLED_KEY = 'tc.deletionCancelled';
function rememberDeletionCancelled(): void {
  try {
    sessionStorage.setItem(DELETION_CANCELLED_KEY, '1');
  } catch {
    // Storage unavailable: the sign-in still works and the deletion is still cancelled.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  // Three states, not two — `null` means "haven't checked localStorage yet."
  // Starts `null` unconditionally (matching what SSR always renders, since
  // there's no localStorage server-side) and only reads the real value
  // after mount. Reading it synchronously here (the original approach) was
  // true-or-false on the client's very first hydration pass for any already
  // -logged-in visitor but was always false during SSR — a guaranteed
  // hydration mismatch on every auth-aware component (MarketingNavAuth,
  // notably). React's recovery from that discards and re-renders the
  // entire document purely client-side, and a client-rendered <script> tag
  // never executes (React only runs inline scripts from real SSR HTML) —
  // so it was silently wiping whatever data-theme the pre-paint script in
  // layout.tsx had just set, on every authenticated marketing-page visit.
  //
  // `null` (not `false`) matters: an earlier version of this fix collapsed
  // straight to `false`, which made `loading` (below) resolve `false` too
  // before the deferred check below had even run — (app)/layout.tsx's route
  // guard reads `!loading && !user` to redirect to /login, so every
  // authenticated hard-reload bounced a genuinely logged-in visitor. `null`
  // keeps `loading` `true` until the real answer is known, same as it was
  // before this whole fix, while still starting identically on server and
  // client so hydration itself stays clean.
  const [hasTokens, setHasTokens] = useState<boolean | null>(null);
  useEffect(() => {
    // Deferred — an effect body must not call setState synchronously
    // (react-hooks/set-state-in-effect), the same pattern useCorrectedNow
    // and SealCeremony use for their own first tick/reset.
    const timer = setTimeout(() => setHasTokens(Boolean(getTokens())), 0);
    return () => clearTimeout(timer);
  }, []);
  const { setKeys, clearKeys } = useKeys();

  const { data, isLoading, isError } = useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: () => loadSessionUser<User>(authApi.getMe),
    enabled: hasTokens === true,
    // While the server cannot be reached, keep asking.
    refetchInterval: (query) => (query.state.status === 'error' ? 5_000 : false),
    // No initialData: `hasTokens` now always starts false (see above) and
    // flips true post-mount, so seeding `null` here as "initial" data would
    // mark the query fresh (staleTime below) before `hasTokens` ever flips —
    // React Query would then never actually fetch once enabled turned true,
    // leaving a real logged-in visitor stuck looking logged-out. `data`
    // already defaults to `null` at the destructure above until a real
    // fetch resolves, so this was doing nothing `hasTokens &&` (loading,
    // below) didn't already cover.
    staleTime: 60_000,
    retry: false,
  });
  const user = data ?? null;
  // Signed in as far as anyone knows, but the account could not be loaded.
  const unavailable = hasTokens === true && isError && data === undefined;

  const setUser = useCallback(
    (nextUser: User | null) => {
      queryClient.setQueryData(ME_QUERY_KEY, nextUser);
    },
    [queryClient],
  );

  const refreshUser = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
  }, [queryClient]);

  const signup: AuthContextValue['signup'] = useCallback(
    async (input) => {
      const { user: newUser, tokens } = await authApi.signup(input);
      clearKeys();
      setTokens(tokens);
      setHasTokens(true);
      setUser(newUser);
      track('signup_completed');
      return newUser;
    },
    [setUser, clearKeys],
  );

  const login: AuthContextValue['login'] = useCallback(
    async (input) => {
      const { user: loggedInUser, tokens, deletionCancelled } = await authApi.login(input);
      if (deletionCancelled) rememberDeletionCancelled();
      clearKeys();
      setTokens(tokens);
      setHasTokens(true);
      setUser(loggedInUser);
      // Only older accounts have a key that the sign-in password opens. A wrap that will not open leaves the
      // person signed in; `KeyGate` asks again when the key is needed.
      if (accountKind(loggedInUser, isMarkedNewFormat(loggedInUser.id)) === 'legacy' && loggedInUser.masterKeyWrap) {
        try {
          const masterKey = await unwrapMasterKeyWithPassword(loggedInUser.masterKeyWrap, input.password);
          setKeys({ kind: 'legacy', userId: loggedInUser.id, masterKey });
        } catch {
          clearKeys();
        }
      }
      return loggedInUser;
    },
    [setUser, setKeys, clearKeys],
  );

  const googleOAuth: AuthContextValue['googleOAuth'] = useCallback(
    async (idToken) => {
      const { user: oauthUser, tokens, deletionCancelled } = await authApi.googleOAuth({ idToken });
      if (deletionCancelled) rememberDeletionCancelled();
      clearKeys();
      setTokens(tokens);
      setHasTokens(true);
      setUser(oauthUser);
      return oauthUser;
    },
    [setUser, clearKeys],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      clearTokens();
      setHasTokens(false);
      setUser(null);
      clearKeys();
    }
  }, [setUser, clearKeys]);

  return (
    <AuthContext.Provider
      value={{ user, unavailable, loading: hasTokens === null || (hasTokens && isLoading) || unavailable, signup, login, googleOAuth, logout, refreshUser, setUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
