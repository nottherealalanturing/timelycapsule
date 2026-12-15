/**
 * Zero-access guard for everything that leaves the browser (or the web Worker)
 * for a third party. Recipient links are `/o/<token>#k2=<capsule key>` (older ones `/c/<token>#k=`): both
 * halves are secrets, and Sentry and PostHog each attach full page URLs on
 * their own, in places this app never writes to.
 *
 * Rule of thumb: allowlist what may go out, never blocklist what may not.
 * A path segment survives only if it is a known fixed route name; query
 * strings and fragments never survive.
 */
export const REDACTED = '[redacted]';
const ID = '[id]';

/** Fixed route names of the web app and the API. Anything else in a path is data. */
const STATIC_SEGMENTS = new Set(
  (
    'account activity announce appearance archive auth avatar billing blocks c capsule capsules careers change ' +
    'collaborators collections complete confirm confirm-read contact-groups contacts data deletion-preview dev ' +
    'duplicate edit email export extend favorite for forgot google guest help home items legal login logout me ' +
    'media members new notification-prefs notifications oauth owner-key-wrap password people place-check places ' +
    'pricing privacy profile purge push-tokens r received recipients recovery-key refresh release remind replies ' +
    'report resend resend-invite reset restore reverse-geocode save schedule seal search sessions set-initial ' +
    'settings signup specimen storage system tags terms tickets time trash try tz-infer unarchive v1 verify ' +
    'verify-email view webhooks withdraw cancel claim commit email-code keys nonce o pending protocol stage'
  ).split(' '),
);

/** `/c/AbC…/x` -> `/c/[id]/[id]`. Never keeps a query string or fragment. */
export function templatePath(pathOrUrl: string): string {
  const path = pathOrUrl.split(/[?#]/)[0] ?? '';
  return path
    .split('/')
    .map((segment) => (segment === '' || STATIC_SEGMENTS.has(segment) ? segment : ID))
    .join('/');
}

export function sanitizeUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return REDACTED;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return REDACTED;
  // Build assets are needed to read stack traces and carry no user data.
  const path = url.pathname.startsWith('/_next/') ? url.pathname : templatePath(url.pathname);
  return `${url.protocol}//${url.host}${path}`;
}

const ABSOLUTE_URL = /\b(?:blob:)?https?:\/\/[^\s"'<>\\`]+/gi;
// A path starting at a word boundary: "/c/abc#k=…", "GET /v1/r/abc?x=1".
const RELATIVE_PATH = /(^|[\s"'=(:,])(\/(?!\/)[A-Za-z0-9_\-.~%/[\]]*(?:[?#][^\s"'<>\\`)]*)?)/g;
const SECRET_PARAM =
  /(^|[#?&;\s"',{])(k|k2|p2|key|token|guestToken|idToken|accessToken|refreshToken|identityGate|placeGate|gateToken|recoveryCode|password|credential|code|signature|X-Amz-[A-Za-z0-9-]+)(=|%3D)[^&\s"'<>#]+/gi;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Backstop for a secret that arrives with no URL around it (an error message
// quoting a key, a token, a wrapped key or a recovery code).
const LONG_RUN = /[A-Za-z0-9_+=-]{22,}/g;

function looksSecret(run: string): boolean {
  if (run.length >= 40) return true;
  const upper = /[A-Z]/.test(run);
  // Mixed letters and digits with capitals, or an all-caps block (base32).
  return (upper && /[0-9]/.test(run)) || (upper && !/[a-z]/.test(run));
}

function scrubPath(path: string): string {
  if (path.startsWith('/_next/')) return path.split(/[?#]/)[0]!;
  return templatePath(path);
}

export function scrubString(input: string): string {
  // URLs are rewritten first and parked, so the later rules cannot mangle
  // the sanitised result (build asset names are long, high-entropy strings).
  const kept: string[] = [];
  const park = (safe: string) => `\u0000${kept.push(safe) - 1}\u0000`;

  const out = input
    .replace(ABSOLUTE_URL, (url) => park(sanitizeUrl(url.replace(/^blob:/i, ''))))
    .replace(RELATIVE_PATH, (_m, lead: string, path: string) => `${lead}${path.length > 1 ? park(scrubPath(path)) : path}`)
    .replace(SECRET_PARAM, (_m, lead: string, name: string, eq: string) => `${lead}${name}${eq}${REDACTED}`)
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(JWT, REDACTED)
    .replace(EMAIL, '[email]')
    .replace(LONG_RUN, (run) => (looksSecret(run) ? REDACTED : run));

  return out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => kept[Number(i)] ?? REDACTED);
}

/** Keys whose values are SDK-generated identifiers, not user data. */
const ID_KEYS = new Set([
  'event_id', 'trace_id', 'span_id', 'parent_span_id', 'segment_id', 'debug_id', 'replay_id', 'release', 'dist',
  'public_key', 'build_id',
]);
const SAFE_ID = /^[A-Za-z0-9._@+-]{1,80}$/;
const MAX_DEPTH = 12;

/** Scrubs every string (and every object key) at any depth. Returns a copy. */
export function scrubDeep<T>(value: T, depth = 0, seen: WeakSet<object> = new WeakSet()): T {
  if (typeof value === 'string') return scrubString(value) as T;
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH || seen.has(value as object)) return REDACTED as T;
  seen.add(value as object);
  let out: unknown;
  if (Array.isArray(value)) {
    out = value.map((item) => scrubDeep(item, depth + 1, seen));
  } else {
    out = Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        scrubString(key),
        ID_KEYS.has(key) && typeof item === 'string' && SAFE_ID.test(item) ? item : scrubDeep(item, depth + 1, seen),
      ]),
    );
  }
  seen.delete(value as object);
  return out as T;
}

export interface LocationLike {
  pathname?: string;
  search?: string;
  hash?: string;
}

/**
 * Pages that hold a secret in their address or handle one on screen: the
 * recipient reveal, the guest flow, password reset, and any URL carrying a key
 * or token. Telemetry is neither started nor allowed to send from these.
 */
export function isSensitiveLocation(location: LocationLike): boolean {
  const path = location.pathname ?? '';
  if (/^\/(c|r|try|reset)(\/|$)/.test(path)) return true;
  if (/(^|[#&])k=/.test(location.hash ?? '')) return true;
  return /[?&](token|guestToken)=/.test(location.search ?? '');
}

export function isOnSensitivePage(): boolean {
  return typeof window !== 'undefined' && !!window.location && isSensitiveLocation(window.location);
}
