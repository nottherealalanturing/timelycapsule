// The real API client: the error the recipient page branches on must survive parsing.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, revealApi } from '../src/lib/api-client';
import { FAKE } from './helpers/secrets';

const reply = (status: number, error: Record<string, unknown>) =>
  vi.fn(async () => new Response(JSON.stringify({ error }), { status }));

afterEach(() => vi.unstubAllGlobals());

describe('revealApi.get errors', () => {
  it('keeps code, status and details.sealType of a 403 seal_not_satisfied', async () => {
    vi.stubGlobal('fetch', reply(403, { code: 'seal_not_satisfied', message: 'The identity seal hasn’t been satisfied yet', details: { sealType: 'identity' }, requestId: 'r1' }));
    const err = await revealApi.get(FAKE.recipientToken).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ status: 403, code: 'seal_not_satisfied', details: { sealType: 'identity' } });
  });

  it('keeps details when the envelope is only loosely valid (numeric requestId)', async () => {
    vi.stubGlobal('fetch', reply(403, { code: 'seal_not_satisfied', message: 'x', details: { sealType: 'identity' }, requestId: 7 }));
    const err = await revealApi.get(FAKE.recipientToken).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 403, details: { sealType: 'identity' } });
  });

  it('a 404 stays a 404 with no details', async () => {
    vi.stubGlobal('fetch', reply(404, { code: 'not_found', message: 'Capsule not found', requestId: 'r2' }));
    const err = await revealApi.get('SHORT').catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 404, code: 'not_found' });
    expect((err as ApiClientError).details).toBeUndefined();
  });

  it('sends the proof only as the API’s identityGate parameter, nowhere in the error', async () => {
    const f = reply(403, { code: 'seal_not_satisfied', message: 'x', details: { sealType: 'identity' }, requestId: 'r3' });
    vi.stubGlobal('fetch', f);
    const err = await revealApi.get(FAKE.recipientToken, { identityGate: FAKE.identityGate }).catch((e: unknown) => e);
    const url = String((f.mock.calls[0] as unknown[])[0]);
    expect(url).toContain(`identityGate=${encodeURIComponent(FAKE.identityGate)}`);
    const shown = JSON.stringify({ m: (err as Error).message, c: (err as ApiClientError).code, d: (err as ApiClientError).details });
    expect(shown).not.toContain(FAKE.identityGate);
    expect(shown).not.toContain(FAKE.recipientToken);
  });
});
