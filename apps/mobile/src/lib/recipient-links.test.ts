import type { Recipient } from '@tc/contracts';
import { newCapsuleKey, readRecipientLink, type UnlockedKeys } from '@tc/crypto/v2';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
const getItem = vi.fn();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: (key: string) => getItem(key),
  setItemAsync: async (key: string, value: string) => void store.set(key, value),
  deleteItemAsync: async (key: string) => void store.delete(key),
}));

const announce = vi.fn();
vi.mock('./api-client', () => ({
  API_URL: 'http://localhost:4001/v1',
  recipientsApi: { announce: (...args: unknown[]) => announce(...args) },
}));

const { deliverRecipientLinks, resolveWebOrigin, webOrigin } = await import('./recipient-links');
const { makeOwnerKeys } = await import('../test-support/v2');
const tokenStore = await import('./recipient-token-store');

const ACCOUNT = 'account-a';
const saveRecipientToken = (recipientId: string, token: string) => tokenStore.saveRecipientToken(ACCOUNT, recipientId, token);
const getRecipientToken = (recipientId: string) => tokenStore.getRecipientToken(ACCOUNT, recipientId);

const CAPSULE_ID = '11111111-1111-1111-1111-111111111111';

function recipient(id: string, overrides: Partial<Recipient> = {}): Recipient {
  return { id, capsuleId: CAPSULE_ID, email: `${id}@example.com`, phone: null, displayName: null, ...overrides } as Recipient;
}

let owner: UnlockedKeys;
let stranger: UnlockedKeys;
beforeAll(async () => {
  owner = await makeOwnerKeys();
  stranger = await makeOwnerKeys('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
});

async function sealedCapsule() {
  const { capsuleKey, ownerKeyWrap } = await newCapsuleKey(owner, CAPSULE_ID);
  return { keys: owner, capsuleKey, capsule: { id: CAPSULE_ID, ownerKeyWrap } };
}

beforeEach(() => {
  store.clear();
  getItem.mockReset().mockImplementation(async (key: string) => store.get(key) ?? null);
  announce.mockReset().mockResolvedValue({});
});

afterEach(() => vi.restoreAllMocks());

describe('deliverRecipientLinks', () => {
  it('announces each recipient with their own id and token, in the web link format with the capsule key in the fragment', async () => {
    const { keys, capsuleKey, capsule } = await sealedCapsule();
    await saveRecipientToken('aaaaaaaa-0000-4000-8000-000000000001', 'token-one');
    await saveRecipientToken('aaaaaaaa-0000-4000-8000-000000000002', 'token-two');

    const delivery = await deliverRecipientLinks({ accountId: ACCOUNT, capsule, recipients: [recipient('aaaaaaaa-0000-4000-8000-000000000001'), recipient('aaaaaaaa-0000-4000-8000-000000000002')], keys, announce: true });

    expect(announce).toHaveBeenCalledTimes(2);
    for (const [id, token] of [['aaaaaaaa-0000-4000-8000-000000000001', 'token-one'], ['aaaaaaaa-0000-4000-8000-000000000002', 'token-two']] as const) {
      const call = announce.mock.calls.find((c) => c[1] === id)!;
      expect(call[0]).toBe(CAPSULE_ID);
      // The notice carries no link: nothing but the two ids leaves the phone.
      expect(call).toHaveLength(2);
      const url = new URL(delivery.links.find((l) => l.recipient.id === id)!.link);
      expect(`${url.origin}${url.pathname}`).toBe(`https://timelycapsule.com/o/${token}`);
      const parsed = readRecipientLink(url.hash)!;
      expect(parsed).toMatchObject({ format: 'v2', capsuleId: CAPSULE_ID, recipientId: id });
      expect(parsed.format === 'v2' && parsed.capsuleKey).toEqual(capsuleKey);
    }
    expect(delivery.links.map((l) => [l.recipient.id, l.reason])).toEqual([['aaaaaaaa-0000-4000-8000-000000000001', 'email_requested'], ['aaaaaaaa-0000-4000-8000-000000000002', 'email_requested']]);
    // Accepted is not delivered: nothing is removed until the owner says so.
    expect(await getRecipientToken('aaaaaaaa-0000-4000-8000-000000000001')).toBe('token-one');
  });

  it('keeps the link and token of a recipient whose email failed, without failing the others', async () => {
    const { keys, capsule } = await sealedCapsule();
    await saveRecipientToken('aaaaaaaa-0000-4000-8000-000000000001', 'token-one');
    await saveRecipientToken('aaaaaaaa-0000-4000-8000-000000000002', 'token-two');
    announce.mockImplementation(async (_c: string, id: string) => {
      if (id === 'aaaaaaaa-0000-4000-8000-000000000002') throw new Error('provider down');
      return {};
    });

    const delivery = await deliverRecipientLinks({ accountId: ACCOUNT, capsule, recipients: [recipient('aaaaaaaa-0000-4000-8000-000000000001'), recipient('aaaaaaaa-0000-4000-8000-000000000002')], keys, announce: true });

    expect(delivery.links.map((l) => l.reason)).toEqual(['email_requested', 'email_failed']);
    expect(delivery.links[1]!.link).toContain('/o/token-two#k2=');
    expect(await getRecipientToken('aaaaaaaa-0000-4000-8000-000000000002')).toBe('token-two');
  });

  it('never calls announce when the owner has not opted in', async () => {
    const { keys, capsule } = await sealedCapsule();
    await saveRecipientToken('aaaaaaaa-0000-4000-8000-000000000001', 'token-one');

    const delivery = await deliverRecipientLinks({ accountId: ACCOUNT, capsule, recipients: [recipient('aaaaaaaa-0000-4000-8000-000000000001')], keys, announce: false });

    expect(announce).not.toHaveBeenCalled();
    expect(delivery.links[0]).toMatchObject({ reason: 'not_emailed' });
  });

  it('hands a phone-only recipient to the owner instead of trusting an announce that sends nothing', async () => {
    const { keys, capsule } = await sealedCapsule();
    await saveRecipientToken('aaaaaaaa-0000-4000-8000-000000000001', 'token-one');

    const delivery = await deliverRecipientLinks({
      accountId: ACCOUNT,
      capsule,
      recipients: [recipient('aaaaaaaa-0000-4000-8000-000000000001', { email: null, phone: '+15555550123' })],
      keys,
      announce: true,
    });

    expect(announce).not.toHaveBeenCalled();
    expect(delivery.links[0]).toMatchObject({ reason: 'no_email' });
  });

  it('reports a recipient with no token on this phone as missing, not as delivered', async () => {
    const { keys, capsule } = await sealedCapsule();

    const delivery = await deliverRecipientLinks({ accountId: ACCOUNT, capsule, recipients: [recipient('aaaaaaaa-0000-4000-8000-000000000001')], keys, announce: true });

    expect(delivery.missing.map((r) => r.id)).toEqual(['aaaaaaaa-0000-4000-8000-000000000001']);
    expect(delivery.links).toEqual([]);
    expect(announce).not.toHaveBeenCalled();
  });

  it('never reads a link saved by another account', async () => {
    const { keys, capsule } = await sealedCapsule();
    await tokenStore.saveRecipientToken('account-b', 'aaaaaaaa-0000-4000-8000-000000000001', 'token-of-b');

    const delivery = await deliverRecipientLinks({ accountId: ACCOUNT, capsule, recipients: [recipient('aaaaaaaa-0000-4000-8000-000000000001')], keys, announce: true });

    expect(delivery.links).toEqual([]);
    expect(delivery.missing.map((r) => r.id)).toEqual(['aaaaaaaa-0000-4000-8000-000000000001']);
    expect(announce).not.toHaveBeenCalled();
  });

  it('sends nothing when the key or storage is unavailable', async () => {
    const { capsule } = await sealedCapsule();
    await saveRecipientToken('aaaaaaaa-0000-4000-8000-000000000001', 'token-one');
    await expect(
      deliverRecipientLinks({ accountId: ACCOUNT, capsule, recipients: [recipient('aaaaaaaa-0000-4000-8000-000000000001')], keys: stranger, announce: true }),
    ).rejects.toThrow();

    const other = await sealedCapsule();
    getItem.mockRejectedValue(new Error('keystore locked'));
    await expect(
      deliverRecipientLinks({ accountId: ACCOUNT, capsule: other.capsule, recipients: [recipient('aaaaaaaa-0000-4000-8000-000000000001')], keys: other.keys, announce: true }),
    ).rejects.toThrow('keystore locked');
    expect(announce).not.toHaveBeenCalled();
  });

  it('never logs a token or link, even when the failure carries it', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { keys, capsule } = await sealedCapsule();
    await saveRecipientToken('aaaaaaaa-0000-4000-8000-000000000001', 'secret-token');
    announce.mockImplementation(async () => {
      throw new Error('could not send secret-token');
    });

    await deliverRecipientLinks({ accountId: ACCOUNT, capsule, recipients: [recipient('aaaaaaaa-0000-4000-8000-000000000001')], keys, announce: true });

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('web origin', () => {
  const LOCAL = 'http://localhost:4001/v1';
  const PRODUCTION_API = 'https://api.timelycapsule.com/v1';

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    // release build (preview and production profiles)
    [false, undefined, PRODUCTION_API, 'https://timelycapsule.com'],
    [false, '   ', PRODUCTION_API, 'https://timelycapsule.com'],
    [false, undefined, LOCAL, 'https://timelycapsule.com'],
    [false, 'https://staging.example.com/', LOCAL, 'https://staging.example.com'],
    // development build
    [true, undefined, LOCAL, 'http://localhost:3001'],
    [true, '', 'http://10.0.2.2:4001/v1', 'http://localhost:3001'], // Android emulator
    [false, undefined, 'http://10.0.2.2:4001/v1', 'https://timelycapsule.com'],
    [true, undefined, 'http://192.168.1.20:4001/v1', 'http://192.168.1.20:3001'],
    [true, undefined, 'http://[::1]:4001/v1', 'http://[::1]:3001'],
    [true, undefined, 'not a url', 'http://localhost:3001'],
    [true, undefined, PRODUCTION_API, 'https://timelycapsule.com'],
    [true, ' http://localhost:3000// ', LOCAL, 'http://localhost:3000'],
  ])('dev=%s, EXPO_PUBLIC_WEB_URL=%j, API %s -> %s', (dev, webUrl, apiUrl, origin) => {
    expect(resolveWebOrigin({ webUrl, apiUrl, dev })).toBe(origin);
  });

  it('takes the origin of links from the running build: __DEV__, the API address and the variable', () => {
    vi.stubEnv('EXPO_PUBLIC_WEB_URL', undefined);
    vi.stubGlobal('__DEV__', true);
    expect(webOrigin()).toBe('http://localhost:3001');
    vi.stubGlobal('__DEV__', false);
    expect(webOrigin()).toBe('https://timelycapsule.com');
    vi.stubEnv('EXPO_PUBLIC_WEB_URL', 'https://staging.example.com');
    expect(webOrigin()).toBe('https://staging.example.com');
  });
});
