import { connectSources } from './build-config';

/**
 * Security headers (T-22 hardening pass). Next's own `headers()` — no new
 * dependency, no middleware — applied to every route.
 *
 * The CSP is the one piece that needed real auditing rather than defaults:
 * `04-ZERO-COST-PLAN.md`'s guarantee is that a recipient's uploaded file can
 * never execute as if it were same-origin script, which is why user media is
 * served from a separate origin in the first place. Every source list below
 * was checked against actual call sites, not assumed:
 *
 * - `connect-src`/`img-src`/`media-src` allow the R2 endpoint
 *   (`*.r2.cloudflarestorage.com`, from `apps/api/src/modules/media/get-adapter.ts` —
 *   the custom domain `usercontent.<domain>` is allowed too, ready for when
 *   that DNS mapping goes live per `plan/PROGRESS.md`) and `blob:` — decrypted
 *   media in `RevealCeremony.tsx`/`MediaTile` is rendered via
 *   `URL.createObjectURL()`, never fetched directly into an `<img>`.
 * - `script-src`/`frame-src` allow `accounts.google.com` —
 *   `GoogleSignInButton.tsx` injects Google's own script tag and iframe.
 * - `connect-src` allows Sentry/PostHog ingest and the one API origin this
 *   build talks to (see `build-config.ts`); localhost appears only in
 *   development and `TC_BUILD_TARGET=local` builds.
 * - `script-src`/`style-src` keep `'unsafe-inline'` — this Next 16/Turbopack
 *   app's RSC streaming relies on inline hydration scripts, and removing it
 *   would need a nonce-per-request wired through middleware, which is a
 *   larger change than this ticket's scope and unverifiable without a full
 *   page-by-page pass across a live instance. Every other directive is
 *   'self'-only, which is the actual XSS vector this ticket cares about: a
 *   malicious upload being treated as same-origin script.
 * - `script-src` also carries `'wasm-unsafe-eval'` — missed in the original
 *   audit and a real production incident, not a hypothetical: `packages/
 *   crypto`'s `deriveKeyFromPassword` runs Argon2id via `hash-wasm`, which
 *   compiles a WebAssembly module. Without this directive Chrome throws
 *   `CompileError: ... 'unsafe-eval' is not an allowed source` on every
 *   password-derived operation — signup, OAuth-initial-password, and
 *   password login all call it — and `MasterKeyGate`'s/`auth-context.tsx`'s
 *   catch blocks swallow that into a generic "Something went wrong" with no
 *   network request ever firing, which is what made this hard to see from
 *   the server side. `'wasm-unsafe-eval'` is the scoped, WASM-only carve-out
 *   (not the much broader `'unsafe-eval'`, which also permits `eval()`/
 *   `new Function()` and would reopen the actual XSS vector this CSP exists
 *   to close).
 *
 * `Permissions-Policy` allows exactly the device APIs this app actually uses
 * — `geolocation` (`PlaceGate.tsx`'s place-seal check) and
 * `camera`/`microphone` (`MediaBlock.tsx`'s voice/video recording) — checked
 * against real call sites rather than disabled by a copy-pasted default.
 */
export function securityHeaders(env: Record<string, string | undefined>): { key: string; value: string }[] {
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://accounts.google.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://usercontent.timelycapsule.com https://*.r2.cloudflarestorage.com",
    "media-src 'self' blob: https://usercontent.timelycapsule.com https://*.r2.cloudflarestorage.com",
    ['connect-src', ...connectSources(env)].join(' '),
    'frame-src https://accounts.google.com',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  return [
    { key: 'Content-Security-Policy', value: csp },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'geolocation=(self), camera=(self), microphone=(self)' },
  ];
}

/** Path prefixes whose URLs carry a recipient token or a private ID: never stored by any cache. */
export const NO_STORE_PATHS = ['/c/*', '/o/*', '/capsule/*', '/collections/*', '/try/capsule/*'];

/**
 * The static export has no server, so these rules are written to Cloudflare's
 * `_headers` file. Rules that match the same URL are combined, so each header
 * name appears in only one rule that can match a given URL.
 */
export function headersFile(env: Record<string, string | undefined>, existing = ''): string {
  const rule = (path: string, headers: string[]) => [path, ...headers.map((h) => `  ${h}`)].join('\n');
  const rules = [
    rule('/*', securityHeaders(env).map((h) => `${h.key}: ${h.value}`)),
    rule('/_next/static/*', ['Cache-Control: public, max-age=31536000, immutable']),
    ...NO_STORE_PATHS.map((path) => rule(path, ['Cache-Control: no-store'])),
  ];
  const text = [existing.trim(), ...rules].filter(Boolean).join('\n\n') + '\n';
  const long = text.split('\n').find((line) => line.length > 2000);
  if (long) throw new Error(`_headers line is over Cloudflare's 2,000 character limit: ${long.slice(0, 60)}…`);
  return text;
}
