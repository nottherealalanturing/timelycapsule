// Runs the real Sentry browser SDK with the shipped options and inspects the
// exact envelopes that would be sent.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installFakeBrowser } from './helpers/fake-browser';
import { FAKE, ORIGIN, REVEAL_URL, survivors } from './helpers/secrets';

const browser = installFakeBrowser(`${ORIGIN}/pricing`);
const envelopes: string[] = [];
let Sentry: typeof import('@sentry/browser');

beforeAll(async () => {
  Sentry = await import('@sentry/browser');
  const { sentryOptions } = await import('../src/lib/telemetry/sentry-options');
  const options = sentryOptions('https://publickey@o1.ingest.de.sentry.io/1', 'client');
  Sentry.init({
    ...options,
    // As if someone re-enabled tracing: transactions must still never leave.
    tracesSampleRate: 1,
    defaultIntegrations: false,
    integrations: options.integrations([Sentry.dedupeIntegration(), Sentry.inboundFiltersIntegration()]),
    transport: () => ({
      send: async (envelope) => {
        envelopes.push(JSON.stringify(envelope));
        return {};
      },
      flush: async () => true,
    }),
  });
});

afterAll(async () => {
  await Sentry.close();
});

describe('Sentry outgoing payloads', () => {
  it('carry no secret from any field of an error event', async () => {
    // Everything here is what the SDK or app code could attach after in-app navigation.
    Sentry.addBreadcrumb({ category: 'navigation', data: { from: `/c/${FAKE.recipientToken}#k=${FAKE.capsuleKey}`, to: '/pricing' } });
    Sentry.addBreadcrumb({ category: 'fetch', data: { url: `https://api.timelycapsule.com/v1/r/${FAKE.recipientToken}`, method: 'GET' } });
    Sentry.addBreadcrumb({ category: 'xhr', data: { url: `https://x.r2.cloudflarestorage.com/o?X-Amz-Signature=${FAKE.signature}` } });
    Sentry.addBreadcrumb({ category: 'console', message: `link ${REVEAL_URL}` });
    Sentry.addBreadcrumb({ category: 'ui.click', message: `button[aria-label="${REVEAL_URL}"]` });
    Sentry.withScope((scope) => {
      scope.setUser({ email: 'person@example.com', id: FAKE.guestToken });
      scope.setTag('from', REVEAL_URL);
      scope.setExtra('nested', { deep: [{ link: REVEAL_URL, key: FAKE.capsuleKey, reset: `/reset?token=${FAKE.resetToken}` }] });
      scope.setContext('trace_like', { 'url.full': REVEAL_URL, 'http.request.header.referer': REVEAL_URL });
      scope.addEventProcessor((event) => ({
        ...event,
        request: { url: REVEAL_URL, query_string: `guestToken=${FAKE.guestToken}`, headers: { Referer: REVEAL_URL, Authorization: `Bearer ${FAKE.resetToken}` } },
        transaction: `/c/${FAKE.recipientToken}`,
      }));
      Sentry.captureException(new Error(`Failed to open ${REVEAL_URL} with key ${FAKE.capsuleKey}`));
    });
    await Sentry.flush(2000);

    expect(envelopes.length).toBeGreaterThan(0);
    const all = envelopes.join('\n') + browser.allPayloads();
    expect(survivors(all)).toEqual([]);
    expect(all).not.toContain('person@example.com');
    expect(all).not.toContain('Referer');
    expect(all).toContain('Failed to open'); // the report is still useful
  });

  it('never sends transactions or spans', async () => {
    const before = envelopes.length;
    Sentry.startSpan({ name: `pageload ${REVEAL_URL}`, forceTransaction: true }, () => {
      Sentry.startSpan({ name: `fetch ${REVEAL_URL}`, attributes: { 'url.full': REVEAL_URL } }, () => {});
    });
    await Sentry.flush(2000);
    const added = envelopes.slice(before).join('\n');
    expect(added).not.toContain('"type":"transaction"');
    expect(added).not.toContain('"type":"span"');
    expect(survivors(added)).toEqual([]);
  });

  it('sends nothing at all while the user is on a capsule page', async () => {
    browser.navigate(REVEAL_URL);
    const before = envelopes.length;
    Sentry.captureException(new Error('boom on reveal page'));
    await Sentry.flush(2000);
    expect(envelopes.slice(before).filter((e) => e.includes('"type":"event"'))).toEqual([]);
    browser.navigate(`${ORIGIN}/pricing`);
  });

  it('filters the tracing, session and replay integrations out of the defaults', async () => {
    const { sentryOptions } = await import('../src/lib/telemetry/sentry-options');
    const names = ['BrowserTracing', 'BrowserSession', 'ProcessSession', 'Replay', 'GlobalHandlers'];
    const kept = sentryOptions('https://k@o1.ingest.de.sentry.io/1', 'x').integrations(names.map((name) => ({ name })));
    expect(kept.map((i) => i.name)).toEqual(['GlobalHandlers']);
  });
});
