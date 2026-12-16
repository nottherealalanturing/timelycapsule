import { generateMasterKey, wrapMasterKeyWithPassword } from '@tc/crypto';
import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// react-native's package.json "main" resolves to Flow-typed source (Metro
// strips Flow via babel; vitest's plain esbuild/rollup pipeline can't parse
// it) — needed here only because api-client.ts's real module (loaded below
// via vi.importActual, to keep its real ApiClientError class) imports
// `Platform` from it.
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const secureStore = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: vi.fn(async (key: string) => secureStore.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    secureStore.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secureStore.delete(key);
  }),
}));

const login = vi.fn();
const logout = vi.fn();
const getMe = vi.fn();
vi.mock('./api-client', async () => {
  const actual = await vi.importActual<typeof import('./api-client')>('./api-client');
  return { ...actual, authApi: { login, logout, getMe } };
});

// Mocked at the module boundary — this file's tests are about auth-context's
// own wipe-on-logout wiring (does it call this, with which account id, at
// which points), not about local-draft-store.ts's real SQLite/crypto
// behavior (local-draft-store.test.ts).
const deleteAllLocalDraftsForAccountFn = vi.fn();
vi.mock('./local-draft-store', () => ({
  deleteAllLocalDraftsForAccount: (...args: unknown[]) => deleteAllLocalDraftsForAccountFn(...args),
}));

const { AuthProvider, useAuth } = await import('./auth-context');
const { KeysProvider, useKeys } = await import('./keys-context');
const { getTokens } = await import('./token-store');
const { saveRecipientToken } = await import('./recipient-token-store');
const { ApiClientError } = await import('./api-client');

function Harness({ onReady }: { onReady: (v: ReturnType<typeof useAuth> & { masterKey: Uint8Array | null }) => void }) {
  const auth = useAuth();
  const { keys } = useKeys();
  const masterKey = keys?.kind === 'legacy' ? keys.masterKey : null;
  onReady({ ...auth, masterKey });
  return null;
}

type Handle = ReturnType<typeof useAuth> & { masterKey: Uint8Array | null };

async function render() {
  let latest!: Handle;
  await act(async () => {
    TestRenderer.create(
      <KeysProvider>
        <AuthProvider>
          <Harness onReady={(v) => (latest = v)} />
        </AuthProvider>
      </KeysProvider>,
    );
  });
  return {
    get current() {
      return latest;
    },
    act: async (fn: () => unknown) => {
      await act(async () => {
        await fn();
      });
    },
  };
}

const user = {
  id: '00000000-0000-0000-0000-000000000000',
  email: 'a@example.com',
  pendingEmail: null,
  displayName: 'A',
  handle: null,
  avatarKey: null,
  birthday: null,
  timezone: 'UTC',
  locale: 'en',
  status: 'active' as const,
  emailVerifiedAt: null,
  masterKeyWrap: null as string | null,
  createdAt: new Date().toISOString(),
};

describe('auth-context.tsx', () => {
  beforeEach(() => {
    secureStore.clear();
    login.mockReset();
    logout.mockReset();
    getMe.mockReset();
    deleteAllLocalDraftsForAccountFn.mockReset().mockResolvedValue(undefined);
  });

  it('hydrates to unauthenticated when no tokens are stored', async () => {
    const h = await render();
    expect(h.current.authState).toBe('unauthenticated');
    expect(h.current.user).toBeNull();
  });

  it('hydrates to authenticated when valid tokens are stored and getMe succeeds', async () => {
    secureStore.set('tc_access_token', 'a1');
    secureStore.set('tc_refresh_token', 'r1');
    getMe.mockResolvedValue({ user });
    const h = await render();
    expect(h.current.authState).toBe('authenticated');
    expect(h.current.user).toEqual(user);
  });

  it('treats an invalid/expired session as logged out and clears tokens', async () => {
    secureStore.set('tc_access_token', 'a1');
    secureStore.set('tc_refresh_token', 'r1');
    getMe.mockRejectedValue(new ApiClientError('unauthorized', 'no', 401));
    const h = await render();
    expect(h.current.authState).toBe('unauthenticated');
    expect(await getTokens()).toBeNull();
  });

  it('login success stores tokens, sets user and authenticated state', async () => {
    login.mockResolvedValue({ user, tokens: { accessToken: 'a2', refreshToken: 'r2', expiresIn: 3600 } });
    const h = await render();
    await h.act(() => h.current.login({ email: user.email, password: 'pw' }));
    expect(h.current.authState).toBe('authenticated');
    expect(h.current.user).toEqual(user);
    expect(await getTokens()).toEqual({ accessToken: 'a2', refreshToken: 'r2' });
  });

  it('login propagates invalid-credentials errors and leaves state unauthenticated', async () => {
    login.mockRejectedValue(new Error('invalid credentials'));
    const h = await render();
    await expect(h.current.login({ email: user.email, password: 'wrong' })).rejects.toThrow();
    expect(h.current.authState).toBe('unauthenticated');
    expect(await getTokens()).toBeNull();
  });

  it('login unwraps the master key inline when masterKeyWrap is present', async () => {
    const key = generateMasterKey();
    const wrap = await wrapMasterKeyWithPassword(key, 'pw');
    login.mockResolvedValue({
      user: { ...user, masterKeyWrap: wrap },
      tokens: { accessToken: 'a3', refreshToken: 'r3', expiresIn: 3600 },
    });
    const h = await render();
    await h.act(() => h.current.login({ email: user.email, password: 'pw' }));
    expect(h.current.masterKey).toEqual(key);
  });

  it('login clears the master key if the unwrap fails (wrong password despite auth succeeding)', async () => {
    const key = generateMasterKey();
    const wrap = await wrapMasterKeyWithPassword(key, 'actual-password');
    login.mockResolvedValue({
      user: { ...user, masterKeyWrap: wrap },
      tokens: { accessToken: 'a4', refreshToken: 'r4', expiresIn: 3600 },
    });
    const h = await render();
    await h.act(() => h.current.login({ email: user.email, password: 'different-password-sent-to-unwrap' }));
    expect(h.current.authState).toBe('authenticated');
    expect(h.current.masterKey).toBeNull();
  });

  it('logout clears tokens, user, master key, and sets unauthenticated', async () => {
    login.mockResolvedValue({ user, tokens: { accessToken: 'a5', refreshToken: 'r5', expiresIn: 3600 } });
    logout.mockResolvedValue(undefined);
    const h = await render();
    await h.act(() => h.current.login({ email: user.email, password: 'pw' }));
    await h.act(() => h.current.logout());
    expect(h.current.authState).toBe('unauthenticated');
    expect(h.current.user).toBeNull();
    expect(h.current.masterKey).toBeNull();
    expect(await getTokens()).toBeNull();
  });

  it('logout clears local state even if the server call fails (network error)', async () => {
    login.mockResolvedValue({ user, tokens: { accessToken: 'a6', refreshToken: 'r6', expiresIn: 3600 } });
    logout.mockRejectedValue(new Error('network error'));
    const h = await render();
    await h.act(() => h.current.login({ email: user.email, password: 'pw' }));
    await h.act(() => h.current.logout());
    expect(h.current.authState).toBe('unauthenticated');
    expect(await getTokens()).toBeNull();
  });

  describe('local encrypted draft wipe (E1.4.4)', () => {
    it('logout wipes every local draft row for the account that was signed in', async () => {
      login.mockResolvedValue({ user, tokens: { accessToken: 'a7', refreshToken: 'r7', expiresIn: 3600 } });
      logout.mockResolvedValue(undefined);
      const h = await render();
      await h.act(() => h.current.login({ email: user.email, password: 'pw' }));
      await h.act(() => h.current.logout());
      expect(deleteAllLocalDraftsForAccountFn).toHaveBeenCalledTimes(1);
      expect(deleteAllLocalDraftsForAccountFn).toHaveBeenCalledWith(user.id);
    });

    it('logout still wipes local drafts even when the server-side logout call fails', async () => {
      login.mockResolvedValue({ user, tokens: { accessToken: 'a8', refreshToken: 'r8', expiresIn: 3600 } });
      logout.mockRejectedValue(new Error('network error'));
      const h = await render();
      await h.act(() => h.current.login({ email: user.email, password: 'pw' }));
      await h.act(() => h.current.logout());
      expect(deleteAllLocalDraftsForAccountFn).toHaveBeenCalledWith(user.id);
    });

    it('does not attempt a wipe on logout when no account was ever signed in', async () => {
      logout.mockResolvedValue(undefined);
      const h = await render();
      await h.act(() => h.current.logout());
      expect(deleteAllLocalDraftsForAccountFn).not.toHaveBeenCalled();
    });

    it('a forced sign-out from an expired/revoked session (401 on refreshUser) also wipes that account\'s local drafts', async () => {
      secureStore.set('tc_access_token', 'a9');
      secureStore.set('tc_refresh_token', 'r9');
      getMe.mockResolvedValueOnce({ user });
      const h = await render();
      expect(h.current.authState).toBe('authenticated');

      const { ApiClientError } = await import('./api-client');
      getMe.mockRejectedValueOnce(new ApiClientError('unauthorized', 'Session expired', 401));
      await h.act(() => h.current.refreshUser());

      expect(h.current.authState).toBe('unauthenticated');
      expect(deleteAllLocalDraftsForAccountFn).toHaveBeenCalledWith(user.id);
    });
  });

  describe('saved recipient links', () => {
    const OWN = `tc_recipient_token_${user.id}_r1`;
    const OTHER = 'tc_recipient_token_other-account_r1';

    async function signedIn() {
      secureStore.clear();
      secureStore.set('tc_access_token', 'access');
      secureStore.set('tc_refresh_token', 'refresh');
      await saveRecipientToken(user.id, 'r1', 'own-token');
      await saveRecipientToken('other-account', 'r1', 'other-token');
    }

    it('keeps them across an app restart, and logout removes only this account\'s', async () => {
      await signedIn();
      getMe.mockResolvedValue({ user });
      const h = await render();
      expect(secureStore.get(OWN)).toBe('own-token');

      logout.mockResolvedValue(undefined);
      await h.act(() => h.current.logout());
      await h.act(() => new Promise((resolve) => setTimeout(resolve, 0)));

      expect(secureStore.has(OWN)).toBe(false);
      expect(secureStore.get(OTHER)).toBe('other-token');
    });

    it('removes them on a forced sign-out', async () => {
      await signedIn();
      getMe.mockResolvedValueOnce({ user });
      const h = await render();

      getMe.mockRejectedValueOnce(new ApiClientError('unauthorized', 'revoked', 401));
      await h.act(() => h.current.refreshUser());
      await h.act(() => new Promise((resolve) => setTimeout(resolve, 0)));

      expect(secureStore.has(OWN)).toBe(false);
    });

    it('keeps the session tokens when the server cannot be reached at startup', async () => {
      await signedIn();
      const before = await getTokens();
      getMe.mockRejectedValue(new ApiClientError('network_error', 'offline', 0));
      await render();

      expect(await getTokens()).toEqual(before);
    });

    it('keeps them when the session check fails at startup (for example, no network)', async () => {
      await signedIn();
      getMe.mockRejectedValue(new Error('network down'));
      const h = await render();

      expect(h.current.authState).toBe('unauthenticated');
      expect(secureStore.get(OWN)).toBe('own-token');
    });
  });
});

