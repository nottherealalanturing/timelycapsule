import * as Sentry from '@sentry/nextjs';
import { initAnalytics, capturePageview } from './lib/analytics';
import { isOnSensitivePage } from './lib/telemetry/scrub';
import { sentryOptions } from './lib/telemetry/sentry-options';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
// A page load that starts on a capsule, guest or reset page never starts
// telemetry. Pages reached by in-app navigation are covered by the scrubbers.
if (dsn && !isOnSensitivePage()) {
  Sentry.init(sentryOptions(dsn, 'client'));
}

initAnalytics();

export function onRouterTransitionStart(url: string): void {
  capturePageview(url);
}
