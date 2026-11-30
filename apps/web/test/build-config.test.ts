import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildEnvProblems, connectSources, PRODUCTION_API_URL } from '../build-config';

/** The committed file, so the test fails if it is ever edited into something unsafe. */
const committed = Object.fromEntries(
  readFileSync(new URL('../.env.production', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const good = { ...committed, TC_TELEMETRY: 'off' };
const telemetry = {
  ...committed,
  TC_TELEMETRY: 'on',
  NEXT_PUBLIC_POSTHOG_KEY: 'phc_x',
  NEXT_PUBLIC_POSTHOG_HOST: 'https://us.i.posthog.com',
  NEXT_PUBLIC_SENTRY_DSN: 'https://k@o1.ingest.de.sentry.io/1',
};

describe('production build configuration', () => {
  it('accepts the committed production values, with telemetry off or fully on', () => {
    expect(buildEnvProblems(good)).toEqual([]);
    expect(buildEnvProblems(telemetry)).toEqual([]);
  });

  it.each([
    undefined, '', 'http://localhost:4001/v1', 'https://localhost/v1', 'http://127.0.0.1:4001/v1',
    'https://staging.timelycapsule.com/v1', 'https://api-dev.timelycapsule.com/v1', 'https://api.timelycapsule.com.evil.test/v1',
    'http://api.timelycapsule.com/v1', 'https://api.timelycapsule.com', 'https://52.59.102.62/v1',
  ])('rejects API URL %s', (url) => {
    expect(buildEnvProblems({ ...good, NEXT_PUBLIC_API_URL: url }).join()).toContain('NEXT_PUBLIC_API_URL');
  });

  it.each(['NEXT_PUBLIC_SITE_URL', 'NEXT_PUBLIC_GOOGLE_OAUTH_WEB_CLIENT_ID', 'TC_TELEMETRY'])('rejects a missing %s', (name) => {
    expect(buildEnvProblems({ ...good, [name]: '' }).join()).toContain(name);
  });

  it('rejects half-configured or contradictory telemetry', () => {
    expect(buildEnvProblems({ ...telemetry, NEXT_PUBLIC_SENTRY_DSN: '' })).toHaveLength(1);
    expect(buildEnvProblems({ ...telemetry, NEXT_PUBLIC_POSTHOG_HOST: 'http://localhost:4001/ph' })).toHaveLength(1);
    expect(buildEnvProblems({ ...good, NEXT_PUBLIC_POSTHOG_KEY: 'phc_x' })).toHaveLength(1);
  });

  it('lets a local build use only a local API', () => {
    expect(buildEnvProblems({ TC_BUILD_TARGET: 'local', NEXT_PUBLIC_API_URL: 'http://localhost:4001/v1' })).toEqual([]);
    expect(buildEnvProblems({ TC_BUILD_TARGET: 'local', NEXT_PUBLIC_API_URL: PRODUCTION_API_URL })).toHaveLength(1);
    expect(buildEnvProblems({ ...good, TC_BUILD_TARGET: 'staging' })).toHaveLength(1);
  });

  it('lets the browser reach PostHog and Sentry only when telemetry is on', () => {
    expect(connectSources(good).join(' ')).not.toMatch(/posthog|sentry/i);
    expect(connectSources({ ...committed }).join(' ')).not.toMatch(/posthog|sentry/i);
    expect(connectSources(telemetry)).toContain('https://us.i.posthog.com');
  });

  it('keeps localhost out of the production CSP', () => {
    expect(connectSources(good).join(' ')).not.toMatch(/localhost|127\.0\.0\.1/);
    expect(connectSources(good)).toContain('https://api.timelycapsule.com');
    expect(connectSources({ TC_BUILD_TARGET: 'local', NEXT_PUBLIC_API_URL: 'http://localhost:4001/v1' })).toContain('http://localhost:4001');
  });
});

describe('next.config', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('throws during a production build with unsafe values, and not during development', async () => {
    const { default: config } = await import('../next.config');
    for (const [k, v] of Object.entries(good)) vi.stubEnv(k, v);
    vi.stubEnv('TC_BUILD_TARGET', '');
    expect(() => config(PHASE_PRODUCTION_BUILD)).not.toThrow();
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost:4001/v1');
    expect(() => config(PHASE_PRODUCTION_BUILD)).toThrow(/Refusing to build/);
    expect(() => config(PHASE_DEVELOPMENT_SERVER)).not.toThrow();
  });
});
