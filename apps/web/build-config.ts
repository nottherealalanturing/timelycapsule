/**
 * Everything a production build of the website must be told. `NEXT_PUBLIC_*`
 * values are compiled into the JavaScript, so a wrong or missing one cannot be
 * corrected after the build: the build has to fail instead. See BUILD.md.
 */
export const PRODUCTION_API_URL = 'https://api.timelycapsule.com/v1';
export const PRODUCTION_SITE_URL = 'https://timelycapsule.com';

type Env = Record<string, string | undefined>;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function parse(url: string | undefined): URL | null {
  try {
    return url ? new URL(url) : null;
  } catch {
    return null;
  }
}

/** Returns every problem found; an empty list means the build may proceed. */
export function buildEnvProblems(env: Env): string[] {
  const problems: string[] = [];
  const target = env.TC_BUILD_TARGET || 'production';
  if (target !== 'production' && target !== 'local') {
    return [`TC_BUILD_TARGET must be unset, "production" or "local" (got "${target}")`];
  }

  const api = env.NEXT_PUBLIC_API_URL;
  if (target === 'local') {
    // A local build may only talk to this machine, so it cannot be mistaken for a real one.
    const url = parse(api);
    if (!url || !LOCAL_HOSTS.has(url.hostname)) problems.push('NEXT_PUBLIC_API_URL must point to localhost when TC_BUILD_TARGET=local');
    return problems;
  }

  // Exact match, not a pattern: this rejects localhost, staging, preview and
  // development hosts, plain http, and typos alike.
  if (api !== PRODUCTION_API_URL) {
    problems.push(`NEXT_PUBLIC_API_URL must be exactly ${PRODUCTION_API_URL} (got ${api ? `"${api}"` : 'nothing'})`);
  }
  if (env.NEXT_PUBLIC_SITE_URL !== PRODUCTION_SITE_URL) {
    problems.push(`NEXT_PUBLIC_SITE_URL must be exactly ${PRODUCTION_SITE_URL}`);
  }
  if (!/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(env.NEXT_PUBLIC_GOOGLE_OAUTH_WEB_CLIENT_ID ?? '')) {
    problems.push('NEXT_PUBLIC_GOOGLE_OAUTH_WEB_CLIENT_ID is missing or is not a Google web client ID');
  }

  // Telemetry must be a stated decision, never an accident of what happens to be set.
  const key = env.NEXT_PUBLIC_POSTHOG_KEY;
  const host = env.NEXT_PUBLIC_POSTHOG_HOST;
  const dsn = env.NEXT_PUBLIC_SENTRY_DSN;
  if (env.TC_TELEMETRY === 'off') {
    if (key || dsn) problems.push('TC_TELEMETRY=off but a PostHog key or Sentry DSN is set');
  } else if (env.TC_TELEMETRY === 'on') {
    if (!key?.startsWith('phc_')) problems.push('TC_TELEMETRY=on needs NEXT_PUBLIC_POSTHOG_KEY (phc_…)');
    const posthogHost = parse(host);
    if (!posthogHost || posthogHost.protocol !== 'https:' || !posthogHost.hostname.endsWith('.posthog.com')) {
      problems.push('TC_TELEMETRY=on needs NEXT_PUBLIC_POSTHOG_HOST (https://….posthog.com)');
    }
    const sentry = parse(dsn);
    if (!sentry || sentry.protocol !== 'https:' || !sentry.hostname.endsWith('.sentry.io')) {
      problems.push('TC_TELEMETRY=on needs NEXT_PUBLIC_SENTRY_DSN (https://…sentry.io/…)');
    }
  } else {
    problems.push('TC_TELEMETRY must be "on" or "off"');
  }
  return problems;
}

export function assertBuildEnv(env: Env): void {
  const problems = buildEnvProblems(env);
  if (problems.length) {
    throw new Error(
      `Refusing to build the website:\n  - ${problems.join('\n  - ')}\n` +
        'Required variables and where they come from: apps/web/BUILD.md. ' +
        'Note that .env.local overrides .env.production.',
    );
  }
}

/** CSP `connect-src`, derived from the same variables so it cannot drift from them. */
export function connectSources(env: Env): string[] {
  const apiOrigin = parse(env.NEXT_PUBLIC_API_URL || 'http://localhost:4001/v1')!.origin;
  const sources = [
    "'self'",
    apiOrigin,
    'https://usercontent.timelycapsule.com',
    'https://*.r2.cloudflarestorage.com',
    'https://accounts.google.com',
  ];
  // With telemetry off the browser itself refuses to contact either service,
  // whatever the JavaScript tries to do.
  if (env.TC_TELEMETRY === 'on') {
    sources.push('https://us.i.posthog.com', 'https://*.ingest.sentry.io', 'https://*.ingest.us.sentry.io', 'https://*.ingest.de.sentry.io');
  }
  if (env.TC_BUILD_TARGET === 'local') {
    // Local stand-ins for analytics and error tracking.
    for (const value of [env.NEXT_PUBLIC_POSTHOG_HOST, env.NEXT_PUBLIC_SENTRY_DSN]) {
      const url = parse(value);
      if (url && LOCAL_HOSTS.has(url.hostname)) sources.push(url.origin);
    }
  }
  return [...new Set(sources)];
}
