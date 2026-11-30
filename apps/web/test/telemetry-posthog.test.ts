// Runs the real posthog-js with the shipped options and inspects every request.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { installFakeBrowser } from './helpers/fake-browser';
import { FAKE, ORIGIN, REVEAL_URL, survivors } from './helpers/secrets';

const browser = installFakeBrowser(`${ORIGIN}/pricing`);
type PostHog = typeof import('posthog-js').default;
let posthog: PostHog;

const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

beforeAll(async () => {
  posthog = (await import('posthog-js')).default;
  const { posthogOptions } = await import('../src/lib/telemetry/posthog-options');
  posthog.init('phc_fake_project_key', {
    ...posthogOptions('https://us.i.posthog.com'),
    // Test transport only: send immediately, uncompressed, through our fetch.
    request_batching: false,
    disable_compression: true,
    opt_out_useragent_filter: true,
    api_transport: 'fetch',
  });
});

describe('PostHog outgoing payloads', () => {
  it('carry no secret, even when the SDK or caller puts one in any property', async () => {
    posthog.register({ $session_entry_url: REVEAL_URL, leaked_super_property: REVEAL_URL });
    posthog.capture('$pageview', { $current_url: REVEAL_URL, $referrer: REVEAL_URL, nested: { link: REVEAL_URL } }, {
      $set: { last_link: REVEAL_URL },
      $set_once: { $initial_current_url: REVEAL_URL },
    });
    posthog.capture('capsule_sealed', { type: `/c/${FAKE.recipientToken}#k=${FAKE.capsuleKey}` });
    await settle();

    const events = browser.sent.filter((r) => /\/(e|i\/v0\/e|batch)\//.test(r.url));
    expect(events.length).toBeGreaterThan(0); // the pipeline really ran
    const all = browser.allPayloads();
    expect(survivors(all)).toEqual([]);
    for (const name of ['$session_entry_url', '$initial_current_url', '$referrer', 'leaked_super_property', '$set_once']) {
      expect(all).not.toContain(`"${name}"`);
    }
    expect(all).toContain('capsule_sealed');
    expect(all).toContain('https://timelycapsule.com/c/[id]'); // templated, not raw
  });

  it('drops every event the app does not send itself, including web vitals and heatmaps', async () => {
    const before = browser.sent.length;
    const vitals = { $current_url: REVEAL_URL, $web_vitals_LCP_event: { $current_url: REVEAL_URL, value: 1 } };
    posthog.capture('$web_vitals', vitals);
    posthog.capture('$$heatmap', { $heatmap_data: { [REVEAL_URL]: [{ x: 1, y: 1 }] } });
    posthog.capture('$exception', { $exception_list: [{ value: REVEAL_URL }] });
    posthog.capture('some_future_event', { link: REVEAL_URL });
    await settle();
    expect(browser.sent.length).toBe(before);
  });

  it('strips heatmap and vitals data attached to an allowed event', async () => {
    posthog.capture('$pageview', {
      $current_url: '/pricing',
      $heatmap_data: { [REVEAL_URL]: [{ x: 1, y: 1 }] },
      $web_vitals_LCP_event: { $current_url: REVEAL_URL },
    });
    await settle();
    expect(survivors(browser.allPayloads())).toEqual([]);
    expect(browser.allPayloads()).not.toContain('$heatmap_data');
  });

  it('never calls the flags endpoint, which would bypass before_send', async () => {
    await settle();
    expect(browser.sent.filter((r) => /\/(flags|decide)\b/.test(r.url))).toEqual([]);
  });

  it('sends nothing while the user is on a sensitive page', async () => {
    browser.navigate(REVEAL_URL);
    const before = browser.sent.length;
    posthog.capture('content_added');
    await settle();
    expect(browser.sent.length).toBe(before);
    browser.navigate(`${ORIGIN}/pricing`);
  });
});

describe('analytics wrapper', () => {
  it.each([REVEAL_URL, `${ORIGIN}/try`, `${ORIGIN}/reset?token=${FAKE.resetToken}`, `${ORIGIN}/signup?guestToken=${FAKE.guestToken}`])(
    'does not start PostHog when the page load begins at %s',
    async (url) => {
      vi.resetModules();
      vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_fake_project_key');
      browser.navigate(url);
      const fresh = (await import('posthog-js')).default;
      const init = vi.spyOn(fresh, 'init');
      const capture = vi.spyOn(fresh, 'capture');
      const analytics = await import('../src/lib/analytics');
      analytics.initAnalytics();
      // …and stays off after in-app navigation away from it.
      browser.navigate(`${ORIGIN}/pricing`);
      analytics.capturePageview('/pricing');
      analytics.track('content_added');
      expect(init).not.toHaveBeenCalled();
      expect(capture).not.toHaveBeenCalled();
      init.mockRestore();
      capture.mockRestore();
      vi.unstubAllEnvs();
    },
  );

  it('templates in-app destinations and skips sensitive ones', async () => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_fake_project_key');
    browser.navigate(`${ORIGIN}/pricing`);
    const fresh = (await import('posthog-js')).default;
    const init = vi.spyOn(fresh, 'init').mockImplementation(() => fresh as never);
    const capture = vi.spyOn(fresh, 'capture').mockImplementation(() => undefined);
    const analytics = await import('../src/lib/analytics');
    analytics.initAnalytics();
    analytics.capturePageview(`/c/${FAKE.recipientToken}#k=${FAKE.capsuleKey}`);
    analytics.capturePageview('/capsule/2cf3134e-9c00-40eb-a5ef-8dc57dca2b5b?x=1#y');
    expect(capture.mock.calls).toEqual([['$pageview', { $current_url: '/capsule/[id]' }]]);
    init.mockRestore();
    capture.mockRestore();
    vi.unstubAllEnvs();
  });

  it('purges stored SDK state that captured a capsule link, and nothing else', async () => {
    const { purgeStoredSecrets } = await import('../src/lib/telemetry/posthog-options');
    browser.localStorage.clear();
    browser.localStorage.setItem('ph_phc_x_posthog', JSON.stringify({ $initial_person_info: { u: REVEAL_URL } }));
    browser.localStorage.setItem('ph_phc_y_posthog', JSON.stringify({ distinct_id: 'abc' }));
    browser.localStorage.setItem('tc-guest-capsule', REVEAL_URL);
    purgeStoredSecrets(browser.localStorage);
    expect(browser.localStorage.getItem('ph_phc_x_posthog')).toBeNull();
    expect(browser.localStorage.getItem('ph_phc_y_posthog')).not.toBeNull();
    expect(browser.localStorage.getItem('tc-guest-capsule')).not.toBeNull();
  });
});
