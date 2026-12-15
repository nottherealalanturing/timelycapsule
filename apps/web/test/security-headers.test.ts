import { describe, expect, it } from 'vitest';
import { headersFile, NO_STORE_PATHS, securityHeaders } from '../security-headers';

const env = {
  NEXT_PUBLIC_API_URL: 'https://api.timelycapsule.com/v1',
  TC_TELEMETRY: 'off',
};

/** The header lines of one `_headers` rule. */
function block(text: string, path: string): string[] {
  const found = text.split('\n\n').find((b) => b.split('\n')[0] === path);
  return (found ?? '').trim().split('\n').slice(1).map((l) => l.trim());
}

describe('securityHeaders', () => {
  it('keeps the policy the server-rendered site sent', () => {
    const csp = securityHeaders(env)[0]!.value;
    expect(csp).toBe(
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://accounts.google.com; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https://usercontent.timelycapsule.com https://*.r2.cloudflarestorage.com; " +
        "media-src 'self' blob: https://usercontent.timelycapsule.com https://*.r2.cloudflarestorage.com; " +
        "connect-src 'self' https://api.timelycapsule.com https://usercontent.timelycapsule.com https://*.r2.cloudflarestorage.com https://accounts.google.com; " +
        "frame-src https://accounts.google.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    );
  });
});

describe('headersFile', () => {
  const text = headersFile(env, '/.well-known/assetlinks.json\n  Content-Type: application/json\n');

  it('applies every security header to every path and keeps existing rules', () => {
    expect(block(text, '/*')).toEqual(securityHeaders(env).map((h) => `${h.key}: ${h.value}`));
    expect(block(text, '/.well-known/assetlinks.json')).toEqual(['Content-Type: application/json']);
  });

  it('forbids storing URLs that carry a recipient token or private ID', () => {
    expect(NO_STORE_PATHS).toEqual(['/c/*', '/o/*', '/capsule/*', '/collections/*', '/try/capsule/*']);
    for (const path of NO_STORE_PATHS) expect(block(text, path)).toEqual(['Cache-Control: no-store']);
  });

  it('never sets Cache-Control on the catch-all rule, which would be combined with the others', () => {
    expect(block(text, '/*').some((l) => l.startsWith('Cache-Control'))).toBe(false);
  });

  it("refuses a line over Cloudflare's limit", () => {
    expect(() => headersFile(env, `/x\n  X-Long: ${'a'.repeat(2001)}`)).toThrow(/2,000/);
  });
});
