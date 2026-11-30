// The real API client with a scripted network.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeBrowser } from './helpers/fake-browser';

const browser = installFakeBrowser('https://timelycapsule.com/home');
const ACCESS = 'tc-access-token';
const REFRESH = 'tc-refresh-token';
const user = {
  id: '2cf3134e-9c00-40eb-a5ef-8dc57dca2b5b', email: 'a@example.com', pendingEmail: null, displayName: 'A', handle: null,
  avatarKey: null, birthday: null, timezone: 'UTC', locale: 'en', status: 'active',
  emailVerifiedAt: '2026-01-01T00:00:00.000Z', masterKeyWrap: null, createdAt: '2026-01-01T00:00:00.000Z',
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const failure = (status: number, code: string) => json(status, { error: { code, message: code, requestId: '1' } });
const newTokens = { tokens: { accessToken: 'new-access', refreshToken: 'new-refresh', expiresIn: 900 } };

type Reply = () => Response | Promise<Response>;
function network(routes: { me: Reply[]; refresh?: Reply[] }) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    const route = url.endsWith('/auth/refresh') ? 'refresh' : 'me';
    calls.push(route);
    const queue = routes[route]!;
    return (queue.length > 1 ? queue.shift()! : queue[0]!)();
  });
  return calls;
}
const offline: Reply = () => { throw new TypeError('Failed to fetch'); };
const tokens = () => [browser.localStorage.getItem(ACCESS), browser.localStorage.getItem(REFRESH)];

async function load() {
  const { authApi } = await import('../src/lib/api-client');
  const { loadSessionUser } = await import('../src/lib/session-user');
  return loadSessionUser(authApi.getMe);
}

beforeEach(() => {
  browser.localStorage.setItem(ACCESS, 'old-access');
  browser.localStorage.setItem(REFRESH, 'old-refresh');
});
afterEach(() => vi.resetModules());

describe('temporary failures keep the session', () => {
  it.each([429, 500, 502, 503, 504])('/me answering %i', async (status) => {
    network({ me: [() => failure(status, 'x')] });
    await expect(load()).rejects.toMatchObject({ status });
    expect(tokens()).toEqual(['old-access', 'old-refresh']);
  });

  it('/me unreachable', async () => {
    network({ me: [offline] });
    await expect(load()).rejects.toThrow('Failed to fetch');
    expect(tokens()).toEqual(['old-access', 'old-refresh']);
  });

  it.each([
    ['429', () => failure(429, 'rate_limited')],
    ['500', () => failure(500, 'internal_error')],
    ['502 with an HTML body', () => new Response('<html>bad gateway</html>', { status: 502 })],
    ['a network error', offline],
    ['a 200 that is not the API', () => new Response('<html></html>', { status: 200 })],
  ] as [string, Reply][])('expired access token and refresh answering %s', async (_n, reply) => {
    network({ me: [() => failure(401, 'unauthorized')], refresh: [reply] });
    await expect(load()).rejects.toMatchObject({ status: 503, code: 'service_unavailable' });
    expect(tokens()).toEqual(['old-access', 'old-refresh']);
  });

  it('recovers on the next attempt once the server is back', async () => {
    network({ me: [() => failure(503, 'x'), () => json(200, { user })] });
    await expect(load()).rejects.toBeTruthy();
    await expect(load()).resolves.toMatchObject({ id: user.id });
  });
});

describe('definitive rejection signs out', () => {
  it.each([400, 401, 403])('refresh answering %i clears the tokens', async (status) => {
    network({ me: [() => failure(401, 'unauthorized')], refresh: [() => failure(status, 'unauthorized')] });
    await expect(load()).resolves.toBeNull();
    expect(tokens()).toEqual([null, null]);
  });

  it('signs out when the account no longer exists', async () => {
    network({ me: [() => failure(404, 'not_found')] });
    await expect(load()).resolves.toBeNull();
    expect(tokens()).toEqual([null, null]);
  });
});

describe('refreshing', () => {
  it('retries the request with the new tokens', async () => {
    const calls = network({ me: [() => failure(401, 'unauthorized'), () => json(200, { user })], refresh: [() => json(200, newTokens)] });
    await expect(load()).resolves.toMatchObject({ id: user.id });
    expect(tokens()).toEqual(['new-access', 'new-refresh']);
    expect(calls).toEqual(['me', 'refresh', 'me']);
  });

  it('keeps tokens another tab rotated while this refresh was being refused', async () => {
    network({
      me: [() => failure(401, 'unauthorized'), () => json(200, { user })],
      refresh: [() => {
        browser.localStorage.setItem(ACCESS, 'other-tab-access');
        browser.localStorage.setItem(REFRESH, 'other-tab-refresh');
        return failure(401, 'unauthorized');
      }],
    });
    await expect(load()).resolves.toMatchObject({ id: user.id });
    expect(tokens()).toEqual(['other-tab-access', 'other-tab-refresh']);
  });

  it('shares one refresh between concurrent requests', async () => {
    let meCalls = 0;
    const calls = network({ me: [() => (++meCalls <= 3 ? failure(401, 'unauthorized') : json(200, { user }))], refresh: [() => json(200, newTokens)] });
    await Promise.all([load(), load(), load()]);
    expect(calls.filter((c) => c === 'refresh')).toHaveLength(1);
  });
});
