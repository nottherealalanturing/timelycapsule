/** Zero-access stage 1: the web app asks for a notice email and never sends the recipient's link. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recipientsApi } from '../src/lib/api-client';

afterEach(() => vi.unstubAllGlobals());

describe.each([
  ['announce', recipientsApi.announce],
  ['resend-invite', recipientsApi.resendInvite],
])('%s', (path, call) => {
  it('sends an empty request: no body, and no link or key anywhere in it', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 202, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    await call('capsule-1', 'recipient-1');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(new RegExp(`/capsules/capsule-1/recipients/recipient-1/${path}$`));
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(JSON.stringify([url, init.headers])).not.toMatch(/#k|\/c\//);
  });
});
