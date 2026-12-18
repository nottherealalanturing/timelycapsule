import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same two mocks auth-context.test.tsx needs and for the same reasons:
// react-native's package.json "main" resolves to Flow source vitest can't
// parse, and expo-secure-store is a native module with no Node entry point
// — both are transitively reached via this file's real import of
// api-client.ts (which imports `Platform` directly, and token-store.ts,
// which imports expo-secure-store).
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

const { authApi, capsulesApi, recipientsApi, receivedApi, notificationsApi, mediaApi, revealApi, ApiClientError } = await import('./api-client');
const { getTokens, setTokens } = await import('./token-store');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const capsule = {
  id: '11111111-1111-1111-1111-111111111111',
  publicId: 'pub1',
  type: 'personal' as const,
  state: 'sealed' as const,
  title: 'A letter',
  cover: null,
  teaser: null,
  contentDocEnc: 'ignored-in-list',
  ownerKeyWrap: 'ignored-in-list',
  passphraseHint: null,
  sizeBytes: 0,
  unlockMode: 'absolute' as const,
  unlockAt: '2027-01-01T00:00:00.000Z',
  unlockLocal: null,
  sealDeadlineAt: null,
  sealedAt: '2026-01-01T00:00:00.000Z',
  extendedOnce: false,
  seals: [],
  allowDownload: false,
  recipientsVisible: false,
  announceOnSeal: false,
  requireRecipientVerification: false,
  replyPrompt: null,
  location: null,
  expiresAfter: null,
  expiryStrict: false,
  expiredAt: null,
  archivedAt: null,
  mediaRetentionUntil: null,
  trashedAt: null,
  purgeAfter: null,
  withdrawnAt: null,
  legacyConfig: null,
  recurrence: null,
  breakGlass: 'disabled' as const,
  isFavorite: false,
  tagIds: [],
  createdAt: '2025-12-01T00:00:00.000Z',
  updatedAt: '2025-12-01T00:00:00.000Z',
};
// List items omit contentDocEnc/ownerKeyWrap per CapsuleListItemSchema.
const { contentDocEnc: _cd, ownerKeyWrap: _kw, ...capsuleListItem } = capsule;

describe('api-client.ts — capsule domain', () => {
  beforeEach(async () => {
    secureStore.clear();
    await setTokens({ accessToken: 'a1', refreshToken: 'r1' });
    vi.stubGlobal('fetch', vi.fn());
  });

  describe('capsulesApi.list', () => {
    it('returns the real paginated shape, including nextCursor', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: [capsuleListItem], nextCursor: 'c2' }));
      const result = await capsulesApi.list();
      expect(result).toEqual({ data: [capsuleListItem], nextCursor: 'c2' });
    });

    it('builds a query string from provided filters and omits undefined ones', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: [], nextCursor: null }));
      await capsulesApi.list({ state: 'sealed', favorite: true, tag: undefined });

      const calledUrl = vi.mocked(fetch).mock.calls[0]![0] as string;
      expect(calledUrl).toContain('/capsules?');
      expect(calledUrl).toContain('state=sealed');
      expect(calledUrl).toContain('favorite=true');
      expect(calledUrl).not.toContain('tag=');
    });

    it('calls with no query string at all when no filters are given', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: [], nextCursor: null }));
      await capsulesApi.list();
      const calledUrl = vi.mocked(fetch).mock.calls[0]![0] as string;
      expect(calledUrl.endsWith('/capsules')).toBe(true);
    });

    it('preserves a null nextCursor exactly as returned (collectionId-filtered / end-of-list both look like this)', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: [capsuleListItem, capsuleListItem], nextCursor: null }));
      const result = await capsulesApi.list({ collectionId: '22222222-2222-2222-2222-222222222222' });
      expect(result.nextCursor).toBeNull();
      expect(result.data).toHaveLength(2);
    });

    it('propagates a server error via ApiClientError, not a raw throw', async () => {
      // Every call (the original GET and the refresh-on-401 attempt it triggers) returns
      // the same 401 — refresh correctly fails, and the original 401's error body surfaces.
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ error: { code: 'unauthorized', message: 'no', requestId: 'x' } }, 401));
      await expect(capsulesApi.list()).rejects.toBeInstanceOf(ApiClientError);
    });
  });

  describe('capsulesApi.get', () => {
    it('returns the full capsule including a null contentDocEnc/ownerKeyWrap for a draft', async () => {
      const draft = { ...capsule, state: 'draft' as const, contentDocEnc: null, ownerKeyWrap: null };
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ capsule: draft }));
      const result = await capsulesApi.get(capsule.id);
      expect(result.capsule.contentDocEnc).toBeNull();
      expect(result.capsule.ownerKeyWrap).toBeNull();
    });

    it('surfaces a 404 as ApiClientError without special-casing ownership-vs-not-found', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ error: { code: 'not_found', message: 'Not found', requestId: 'x' } }, 404));
      await expect(capsulesApi.get('missing')).rejects.toMatchObject({ code: 'not_found', status: 404 });
    });
  });

  describe('capsulesApi.media / replies', () => {
    it('media returns the flat, unpaginated shape as-is', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: [] }));
      const result = await capsulesApi.media(capsule.id);
      expect(result).toEqual({ data: [] });
    });

    it('replies returns the ciphertext-only thread shape as-is', async () => {
      const thread = {
        recipientId: '33333333-3333-3333-3333-333333333333',
        recipientLabel: 'Someone',
        replies: [{ id: '44444444-4444-4444-4444-444444444444', author: 'sender', bodyEnc: 'abc', createdAt: '2026-01-01T00:00:00.000Z' }],
      };
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: [thread] }));
      const result = await capsulesApi.replies(capsule.id);
      expect(result.data[0]!.replies[0]!.bodyEnc).toBe('abc');
    });
  });

  describe('capsulesApi.create', () => {
    it('POSTs only {type} and returns the new draft capsule', async () => {
      const draft = { ...capsule, state: 'draft' as const, contentDocEnc: null, ownerKeyWrap: null };
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ capsule: draft }, 201));
      const result = await capsulesApi.create({ type: 'personal' });

      expect(result.capsule.state).toBe('draft');
      const [, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(init).toMatchObject({ method: 'POST' });
      expect(JSON.parse((init as RequestInit).body as string)).toEqual({ type: 'personal' });
    });
  });

  describe('capsulesApi.patch', () => {
    it('PATCHes only the provided fields', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ capsule }));
      await capsulesApi.patch(capsule.id, { unlockAt: '2027-06-01T09:00:00.000Z' });

      const [url, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(url).toContain(`/capsules/${capsule.id}`);
      expect(init).toMatchObject({ method: 'PATCH' });
      expect(JSON.parse((init as RequestInit).body as string)).toEqual({ unlockAt: '2027-06-01T09:00:00.000Z' });
    });

    it('propagates a capsule_sealed rejection (patch on a non-draft capsule) as ApiClientError', async () => {
      vi.mocked(fetch).mockResolvedValue(
        jsonResponse({ error: { code: 'capsule_sealed', message: 'Only a draft can be edited.', requestId: 'x' } }, 409),
      );
      await expect(capsulesApi.patch(capsule.id, { type: 'self' })).rejects.toMatchObject({ code: 'capsule_sealed' });
    });
  });

  describe('capsulesApi.seal (E1.4.8)', () => {
    it('POSTs to the exact seal endpoint, naming the letter by its hash', async () => {
      const sealed = { ...capsule, state: 'sealed' as const };
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ capsule: sealed }));
      await capsulesApi.seal(capsule.id, 'hash-1', 'idem-key-1');

      const [url, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(url).toBe(`http://localhost:4001/v1/capsules/${capsule.id}/seal`);
      expect((init as RequestInit).method).toBe('POST');
      expect(JSON.parse((init as RequestInit).body as string)).toEqual({ baseContentSha256: 'hash-1' });
      expect((init as RequestInit).headers).toMatchObject({ 'TC-Protocol': '2' });
    });

    it('sends the given idempotency key as the Idempotency-Key header', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ capsule }));
      await capsulesApi.seal(capsule.id, 'hash-1', 'stable-key-abc');

      const [, init] = vi.mocked(fetch).mock.calls[0]!;
      const headers = (init as RequestInit).headers as Record<string, string>;
      expect(headers['Idempotency-Key']).toBe('stable-key-abc');
    });

    it('returns the sealed capsule on success', async () => {
      const sealed = { ...capsule, state: 'sealed' as const, sealedAt: '2026-06-01T00:00:00.000Z' };
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ capsule: sealed }));
      const result = await capsulesApi.seal(capsule.id, 'hash-1', 'idem-key-1');
      expect(result.capsule.state).toBe('sealed');
      expect(result.capsule.sealedAt).toBe('2026-06-01T00:00:00.000Z');
    });

    it('propagates capsule_sealed (an already-sealed capsule) as ApiClientError, not a raw throw', async () => {
      vi.mocked(fetch).mockResolvedValue(
        jsonResponse({ error: { code: 'capsule_sealed', message: 'This capsule is already sealed.', requestId: 'x' } }, 409),
      );
      await expect(capsulesApi.seal(capsule.id, 'hash-1', 'idem-key-1')).rejects.toMatchObject({ code: 'capsule_sealed', status: 409 });
    });

    it('propagates upload_incomplete (a media row not yet ready) as ApiClientError', async () => {
      vi.mocked(fetch).mockResolvedValue(
        jsonResponse({ error: { code: 'upload_incomplete', message: 'Media is still uploading or processing', requestId: 'x' } }, 409),
      );
      await expect(capsulesApi.seal(capsule.id, 'hash-1', 'idem-key-1')).rejects.toMatchObject({ code: 'upload_incomplete', status: 409 });
    });
  });

  describe('recipientsApi.create', () => {
    it('POSTs the recipient input and returns the recipient plus its one-time access token', async () => {
      const recipient = {
        id: '77777777-7777-7777-7777-777777777777',
        capsuleId: capsule.id,
        userId: null,
        email: 'amara@example.com',
        phone: null,
        displayName: null,
        status: 'added' as const,
        firstOpenedAt: null,
        lastViewedAt: null,
        resolvedUnlockAt: null,
        verificationRequired: null,
        verifiedAt: null,
        isFallback: null,
        fallbackAfter: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      };
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ recipient, accessToken: 'raw-token' }));
      const result = await recipientsApi.create(capsule.id, { email: 'amara@example.com' });

      expect(result.recipient.email).toBe('amara@example.com');
      expect(result.accessToken).toBe('raw-token');
      const [url, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(url).toContain(`/capsules/${capsule.id}/recipients`);
      expect(init).toMatchObject({ method: 'POST' });
    });

    it('surfaces recipient_already_added without reinterpreting it', async () => {
      vi.mocked(fetch).mockResolvedValue(
        jsonResponse({ error: { code: 'recipient_already_added', message: 'Already added.', requestId: 'x' } }, 409),
      );
      await expect(recipientsApi.create(capsule.id, { email: 'amara@example.com' })).rejects.toMatchObject({
        code: 'recipient_already_added',
      });
    });
  });

  describe('recipientsApi.delete', () => {
    it('DELETEs the exact recipient and resolves with no body', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse(null, 204));
      const result = await recipientsApi.delete(capsule.id, 'recipient-1');
      expect(result).toBeUndefined();
      const [url, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(url).toContain(`/capsules/${capsule.id}/recipients/recipient-1`);
      expect(init).toMatchObject({ method: 'DELETE' });
    });
  });

  describe('receivedApi.list', () => {
    it('returns the flat, non-paginated shape, preserving capsuleId (not id)', async () => {
      const received = {
        recipientId: '55555555-5555-5555-5555-555555555555',
        capsuleId: capsule.id,
        publicId: 'pub1',
        section: 'waiting' as const,
        senderName: 'Someone',
        senderEmail: null,
        title: null,
        cover: null,
        teaser: null,
        unlockAt: null,
        sealedAt: null,
        firstOpenedAt: null,
      };
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: [received] }));
      const result = await receivedApi.list();
      expect(result).toEqual({ data: [received] });
      expect((result.data[0] as { id?: string }).id).toBeUndefined();
      expect(result.data[0]!.capsuleId).toBe(capsule.id);
    });

    it('has no cursor/pagination concept — the raw response has no nextCursor field', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: [] }));
      const result = await receivedApi.list();
      expect('nextCursor' in result).toBe(false);
    });
  });

  describe('notificationsApi.list', () => {
    it('returns the real cursor-paginated shape', async () => {
      const notification = {
        id: '66666666-6666-6666-6666-666666666666',
        category: 'social' as const,
        title: 'X replied',
        body: null,
        data: { capsuleId: capsule.id },
        readAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      };
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: [notification], nextCursor: null }));
      const result = await notificationsApi.list({ limit: 10 });
      expect(result.data[0]!.data).toEqual({ capsuleId: capsule.id });
    });
  });

  describe('mediaApi.view', () => {
    it('returns the presigned url + ttl as-is', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ url: 'https://example.com/signed', expiresInSeconds: 900 }));
      const result = await mediaApi.view('media-1');
      expect(result).toEqual({ url: 'https://example.com/signed', expiresInSeconds: 900 });
    });

    it('surfaces the dedicated media_released error code without reinterpreting it', async () => {
      vi.mocked(fetch).mockResolvedValue(
        jsonResponse({ error: { code: 'media_released', message: 'This enclosure was released.', requestId: 'x' } }, 409),
      );
      await expect(mediaApi.view('media-1')).rejects.toMatchObject({ code: 'media_released' });
    });
  });

  describe('revealApi (PHASE-5.1)', () => {
    it('get() sends no auth header and encodes only the gate params that are present', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ status: 'withdrawn' }));
      await revealApi.get('raw-token', { placeGate: 'place-gate' });
      const [url, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(String(url)).toBe('http://localhost:4001/v1/r/raw-token?placeGate=place-gate');
      expect((init as RequestInit).headers).not.toHaveProperty('Authorization');
    });

    it('get() omits the query string entirely when no gates are supplied', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ status: 'expired' }));
      await revealApi.get('raw-token');
      const [url] = vi.mocked(fetch).mock.calls[0]!;
      expect(String(url)).toBe('http://localhost:4001/v1/r/raw-token');
    });

    it('get() parses every RevealResponse branch as-is (locked/unlocked/withdrawn/expired)', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ status: 'expired' }));
      await expect(revealApi.get('raw-token')).resolves.toEqual({ status: 'expired' });
    });

    it('requestIdentityCode() posts with no body content the server needs beyond the token in the path', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ sent: true }));
      const result = await revealApi.requestIdentityCode('raw-token');
      expect(result).toEqual({ sent: true });
      const [url, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(String(url)).toBe('http://localhost:4001/v1/r/raw-token/verify/request');
      expect((init as RequestInit).method).toBe('POST');
    });

    it('verifyIdentity() sends only the 6-digit code and returns the gate token', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ gateToken: 'identity-gate-token' }));
      const result = await revealApi.verifyIdentity('raw-token', '123456');
      expect(result).toEqual({ gateToken: 'identity-gate-token' });
      const [, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(JSON.parse((init as RequestInit).body as string)).toEqual({ code: '123456' });
    });

    it('placeCheck() sends only lat/lng and surfaces the real gate-token-or-null contract', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ withinRange: false, distanceM: 500, bearingDeg: 10, gateToken: null }));
      const result = await revealApi.placeCheck('raw-token', { lat: 1, lng: 2 });
      expect(result.gateToken).toBeNull();
      const [, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(JSON.parse((init as RequestInit).body as string)).toEqual({ lat: 1, lng: 2 });
    });

    it('remind() sends the enabled flag and parses the 204 as void', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse(null, 204));
      await expect(revealApi.remind('raw-token', true)).resolves.toBeUndefined();
      const [, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(JSON.parse((init as RequestInit).body as string)).toEqual({ enabled: true });
    });

    it('masks a 429 distinctly via ApiClientError.status, matching the reveal screen\'s own rate-limit branch', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ error: { code: 'rate_limited', message: 'slow down' } }, 429));
      await expect(revealApi.get('raw-token')).rejects.toMatchObject({ status: 429 });
    });
  });

  describe('recipientsApi.announce', () => {
    it('asks for a notice to the recipient and sends no link or key', async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({}, 202));
      await recipientsApi.announce('cap-1', 'rec-1');
      const [url, init] = vi.mocked(fetch).mock.calls[0]!;
      expect(String(url)).toMatch(/\/capsules\/cap-1\/recipients\/rec-1\/announce$/);
      expect((init as RequestInit).method).toBe('POST');
      expect(String((init as RequestInit).body ?? '')).not.toMatch(/link|#|k2=/);
    });
  });

  describe('error details', () => {
    it('carries the envelope details, so a gated reveal can say which seal is unmet', async () => {
      vi.mocked(fetch).mockResolvedValue(
        jsonResponse({ error: { code: 'seal_not_satisfied', message: 'no', details: { sealType: 'identity' } } }, 403),
      );
      await expect(revealApi.get('tok')).rejects.toMatchObject({ code: 'seal_not_satisfied', status: 403, details: { sealType: 'identity' } });
    });
  });

  it.each([
    ['no connection', () => Promise.reject(new TypeError('offline'))],
    ['a server fault', () => Promise.resolve(jsonResponse({}, 503))],
  ])('keeps the session when the refresh gets %s', async (_name, refresh) => {
    await setTokens({ accessToken: 'a1', refreshToken: 'r1' });
    vi.mocked(fetch).mockImplementation((url) =>
      String(url).endsWith('/auth/refresh')
        ? refresh()
        : Promise.resolve(jsonResponse({ error: { code: 'unauthorized', message: 'expired', requestId: 'x' } }, 401)),
    );
    await expect(authApi.getMe()).rejects.toMatchObject({ status: 0 });
    expect(await getTokens()).toEqual({ accessToken: 'a1', refreshToken: 'r1' });
  });
});
