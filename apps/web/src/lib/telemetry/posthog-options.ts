import type { CaptureResult, PostHogConfig } from 'posthog-js';
import { isOnSensitivePage, sanitizeUrl, scrubString, templatePath } from './scrub';

/**
 * The only event properties allowed to leave. PostHog adds many URL-bearing
 * ones by itself (`$session_entry_url`, `$initial_current_url` inside `$set_once`,
 * `$referrer`, `$initial_person_info`, …) and adds new ones between releases,
 * so anything not listed here is dropped.
 */
const SDK_PROPERTIES = new Set([
  'token', 'distinct_id', '$device_id', '$session_id', '$window_id', '$insert_id', '$time', '$lib', '$lib_version',
  '$browser', '$browser_version', '$os', '$os_version', '$device_type', '$screen_height', '$screen_width',
  '$viewport_height', '$viewport_width', '$is_identified', '$process_person_profile',
]);
/** SDK identifiers are random values that must survive unchanged. */
const VERBATIM = new Set(['token', 'distinct_id', '$device_id', '$session_id', '$window_id', '$insert_id']);
/** This app's own structural event properties (see analytics.ts). */
const APP_PROPERTIES = new Set(['type']);

/**
 * The only events this app sends. The SDK can add its own (`$web_vitals`,
 * heatmap and exception events) when a project setting asks for them; the
 * July 31 capsule key left the browser exactly that way.
 */
const EVENTS = new Set(['$pageview', 'signup_completed', 'composer_opened', 'content_added', 'schedule_set', 'capsule_sealed']);

export function sanitizePostHogEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event || !EVENTS.has(event.event) || isOnSensitivePage()) return null;
  const source = (event.properties ?? {}) as Record<string, unknown>;
  const properties: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(source)) {
    if (!SDK_PROPERTIES.has(name) && !APP_PROPERTIES.has(name)) continue;
    if (value !== null && typeof value === 'object') continue;
    properties[name] = typeof value === 'string' && !VERBATIM.has(name) ? scrubString(value) : value;
  }
  if (typeof source.$current_url === 'string') {
    properties.$current_url = /^https?:/i.test(source.$current_url)
      ? sanitizeUrl(source.$current_url)
      : templatePath(source.$current_url);
  }
  if (typeof source.$pathname === 'string') properties.$pathname = templatePath(source.$pathname);
  if (typeof source.$host === 'string') properties.$host = scrubString(source.$host);
  // `$set` / `$set_once` (person properties) are deliberately not carried over.
  return { uuid: event.uuid, event: event.event, properties, timestamp: event.timestamp } as CaptureResult;
}

export function posthogOptions(apiHost: string): Partial<PostHogConfig> {
  return {
    api_host: apiHost,
    // Cookie-less per the T-20 ticket text: no cross-site cookie, no
    // consent banner needed since nothing personally-identifying is set.
    persistence: 'localStorage',
    // Pageviews are sent manually with a templated path (see analytics.ts).
    capture_pageview: false,
    capture_pageleave: false,
    // Autocapture reads DOM text/attribute values, which is exactly the
    // kind of accidental content leak the content-blind rule exists to prevent.
    autocapture: false,
    rageclick: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    capture_performance: false,
    capture_exceptions: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    // /flags requests carry person properties and never pass through before_send.
    advanced_disable_flags: true,
    // No remote scripts (they were already blocked by the CSP).
    disable_external_dependency_loading: true,
    save_referrer: false,
    save_campaign_params: false,
    before_send: sanitizePostHogEvent,
  };
}

/**
 * Earlier builds let PostHog persist the first page URL, fragment included, in
 * this browser's localStorage. Remove any such stored state before starting.
 */
export function purgeStoredSecrets(storage: Pick<Storage, 'length' | 'key' | 'getItem' | 'removeItem'>): void {
  const doomed: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const name = storage.key(i);
    if (!name || !/^(ph_|__ph)/.test(name)) continue;
    const value = storage.getItem(name) ?? '';
    if (/#k=|%23k%3D|\/c\/|[?&](token|guestToken)=/i.test(value)) doomed.push(name);
  }
  doomed.forEach((name) => storage.removeItem(name));
}
