import posthog from 'posthog-js';
import { posthogOptions, purgeStoredSecrets } from './telemetry/posthog-options';
import { isOnSensitivePage, isSensitiveLocation, templatePath } from './telemetry/scrub';

/**
 * The plan's hard privacy rule (03-ARCHITECTURE §19, "content-blind"): event
 * properties may only ever be structural metadata — booleans, counts,
 * enums — never anything a user typed (no capsule title, letter text,
 * recipient name/email, tag names, etc). If a value came from a text input
 * anywhere in the composer, it does not belong in an event property.
 */
type EventProps = Record<string, string | number | boolean | undefined>;

/** Activation funnel per 03-ARCHITECTURE §19: signup -> composer_opened -> content_added -> schedule_set -> capsule_sealed (activation event). */
export type AnalyticsEvent =
  | 'signup_completed'
  | 'composer_opened'
  | 'content_added'
  | 'schedule_set'
  | 'capsule_sealed';

let started = false;

export function initAnalytics(): void {
  if (typeof window === 'undefined') return;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  try {
    purgeStoredSecrets(window.localStorage);
  } catch {
    // storage unavailable (private mode) — nothing persisted to purge
  }
  // Never started on a page that holds a secret in its address, and stays off
  // for the rest of that page load.
  if (!key || isOnSensitivePage()) return;

  posthog.init(key, posthogOptions(process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com'));
  started = true;
}

export function capturePageview(url: string): void {
  if (!started) return;
  // The router hands over the destination, which can be a capsule link.
  const destination = new URL(url, window.location.origin);
  if (isSensitiveLocation(destination)) return;
  posthog.capture('$pageview', { $current_url: templatePath(destination.pathname) });
}

export function track(event: AnalyticsEvent, props?: EventProps): void {
  if (!started) return;
  posthog.capture(event, props);
}
