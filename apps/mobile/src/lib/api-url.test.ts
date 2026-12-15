import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('./token-store', () => ({ clearTokens: vi.fn(), getTokens: vi.fn(), setTokens: vi.fn() }));

async function load(env: string | undefined, dev: boolean | undefined) {
  vi.resetModules();
  if (env === undefined) vi.stubEnv('EXPO_PUBLIC_API_URL', undefined as unknown as string);
  else vi.stubEnv('EXPO_PUBLIC_API_URL', env);
  vi.stubGlobal('__DEV__', dev);
  return (await import('./api-client')).API_URL;
}

describe('API address', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('a release build with no variable talks to production, never to a development address', async () => {
    expect(await load(undefined, false)).toBe('https://api.timelycapsule.com/v1');
  });

  it('a development build keeps the local address', async () => {
    expect(await load(undefined, true)).toBe('http://10.0.2.2:4001/v1');
  });

  it('the variable always wins', async () => {
    expect(await load('https://staging.example.test/v1', false)).toBe('https://staging.example.test/v1');
  });
});
