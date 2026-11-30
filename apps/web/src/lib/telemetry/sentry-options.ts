import type { Breadcrumb, ErrorEvent } from '@sentry/nextjs';
import { isOnSensitivePage, scrubDeep } from './scrub';

/**
 * One option set for the browser and the server runtime, so the tests exercise
 * exactly what ships. Error reporting only:
 *
 * - No performance tracing. Transaction and span events were the channel that
 *   carried `#k=` (request.url, navigation breadcrumbs, span descriptions),
 *   and this app does not depend on them.
 * - No sessions, no client reports, no default PII.
 * - Every outgoing error is rebuilt through `scrubDeep`.
 */
const DROPPED_INTEGRATIONS = new Set(['BrowserTracing', 'BrowserSession', 'ProcessSession', 'Replay', 'ReplayCanvas']);

export function scrubSentryEvent<E extends object>(event: E): E {
  const copy = { ...(event as Record<string, unknown>) };
  const request = copy.request as Record<string, unknown> | undefined;
  if (request) {
    // Headers carry Referer (the previous page URL), cookies and auth.
    copy.request = { method: request.method, url: request.url };
  }
  delete copy.user;
  // Not data about the event: SDK bookkeeping that may hold live objects.
  const processing = copy.sdkProcessingMetadata;
  delete copy.sdkProcessingMetadata;
  const scrubbed = scrubDeep(copy) as Record<string, unknown>;
  if (processing !== undefined) scrubbed.sdkProcessingMetadata = {};
  return scrubbed as E;
}

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  // Console output and DOM interactions can quote what the user wrote
  // (selectors include labels such as file names).
  if (breadcrumb.category === 'console' || breadcrumb.category?.startsWith('ui.')) return null;
  return scrubDeep(breadcrumb);
}

export function sentryOptions(dsn: string, environment: string) {
  return {
    dsn,
    environment,
    sendDefaultPii: false,
    sendClientReports: false,
    integrations: <T extends { name: string }>(defaults: T[]): T[] => defaults.filter((i) => !DROPPED_INTEGRATIONS.has(i.name)),
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend: (event: ErrorEvent, hint?: { attachments?: unknown[] }) => {
      if (isOnSensitivePage()) return null;
      if (hint) hint.attachments = [];
      return scrubSentryEvent(event);
    },
    // Tracing is off; this makes sure a future sample rate cannot turn the channel back on silently.
    beforeSendTransaction: () => null,
  };
}
