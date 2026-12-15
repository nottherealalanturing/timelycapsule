/**
 * Who may do what while the new format is in force (TC_V2=on). `requireAuth()` applies
 * `accountAccessError` to every signed-in request: anything not listed here is refused.
 *
 * The protocol header is compatibility signalling, not a security control: the content
 * checks and the database guards hold whatever a client claims.
 */
import { PROTOCOL_HEADER, PROTOCOL_VERSION } from '@tc/contracts';
import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../../lib/errors.js';
import { accountUpgradeRequired, creationPausedError, keysRequired, updateRequired, v2NotEnabled } from './errors.js';
import { creationPaused, v2Enabled } from './flags.js';

export const isCurrentClient = (req: Request): boolean => req.header(PROTOCOL_HEADER) === PROTOCOL_VERSION;

export function assertV2Enabled(): void {
  if (!v2Enabled()) throw v2NotEnabled();
}

export function assertCreationOpen(): void {
  if (creationPaused()) throw creationPausedError();
}

/** Ahead of idempotency and validation, so a refusal is never stored and replayed later. */
export function requireCreationOpen(_req: Request, _res: Response, next: NextFunction): void {
  next(creationPaused() ? creationPausedError() : undefined);
}

/** Signing up and guest writes need a current client once the new format is in force. */
export function assertCurrentClientWhenV2(currentClient: boolean): void {
  if (v2Enabled() && !currentClient) throw updateRequired();
}

/** Sign-in and password reset: an older app may still reach an older account, and nothing else. */
export function assertClientMayUseAccount(currentClient: boolean, cryptoVersion: string): void {
  if (cryptoVersion !== 'legacy') assertCurrentClientWhenV2(currentClient);
}

type Rule = [method: string, path: RegExp];

/** Ending sessions, the account itself, notices and safety. Open to older-key and keyless accounts alike. */
const ACCOUNT_WRITES: Rule[] = [
  ['DELETE', /^\/auth\/sessions\/[^/]+$/],
  ['POST', /^\/auth\/verify-email(\/resend)?$/],
  ['POST', /^\/auth\/password\/change$/],
  ['PATCH', /^\/me$/],
  ['DELETE', /^\/me$/],
  ['POST', /^\/me\/deletion-nonce$/],
  ['POST', /^\/me\/export$/],
  ['POST', /^\/notifications\/read$/],
  ['PUT', /^\/me\/notification-prefs$/],
  ['DELETE', /^\/me\/push-tokens\/[^/]+$/],
  ['POST', /^\/blocks$/],
  ['DELETE', /^\/blocks\/[^/]+$/],
  ['POST', /^\/received\/[^/]+\/report$/],
];

/** Older keys: may also put away, withdraw and delete its own capsules. Never creates or re-keys anything. */
export const LEGACY_WRITES: Rule[] = [
  ...ACCOUNT_WRITES,
  ['POST', /^\/capsules\/[^/]+\/(archive|unarchive|trash|restore|withdraw|purge)$/],
];

/** No keys yet: account management and the one-time key registration. No capsule, media, recipient or reply writes. */
export const KEYLESS_WRITES: Rule[] = [
  ...ACCOUNT_WRITES,
  ['POST', /^\/auth\/password\/set-initial$/],
  ['POST', /^\/me\/email\/(change|confirm)$/],
  ['POST', /^\/me\/avatar$/],
  ['POST', /^\/me\/push-tokens$/],
  ['POST', /^\/keys(\/(nonce|email-code|pending|pending\/commit))?$/],
  ['DELETE', /^\/keys\/pending$/],
];

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const NEVER_GATED = /^\/auth\/(refresh|logout)$/;
const listed = (rules: Rule[], method: string, path: string) => rules.some(([m, p]) => m === method && p.test(path));

export function accountAccessError(req: Request, cryptoVersion: string): ApiError | null {
  if (!v2Enabled()) return null;
  // A path this cannot read (another case, say, which Express would still route) matches no rule, so is refused.
  const path = (req.originalUrl.split('?')[0] ?? '').replace(/^\/v1/, '').replace(/(.)\/$/, '$1');
  if (NEVER_GATED.test(path)) return null;
  const current = isCurrentClient(req);
  const safe = SAFE_METHODS.has(req.method);

  if (cryptoVersion === 'legacy') {
    if (safe || listed(LEGACY_WRITES, req.method, path)) return null;
    return current ? accountUpgradeRequired() : updateRequired();
  }
  if (!current) return updateRequired();
  if (cryptoVersion === 'v2' || safe || listed(KEYLESS_WRITES, req.method, path)) return null;
  return keysRequired();
}

// ── Secrets no request may carry ──────────────────────────────────────────

const NEW_LINK_SECRET = /(#|%23)(k2|p2)(=|%3D)/i;
const OLD_LINK_SECRET = /(#|%23)k(=|%3D)/i;
/** These two discard a submitted `link` unread (modules/recipients), so a stale page still gets its notice sent. */
const DISCARDS_LINK = /^\/v1\/capsules\/[^/]+\/recipients\/[^/]+\/(announce|resend-invite)\/?$/;

function carriesLinkSecret(root: unknown, includeOld: boolean): boolean {
  const pending: unknown[] = [root];
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === 'string') {
      if (NEW_LINK_SECRET.test(value) || (includeOld && OLD_LINK_SECRET.test(value))) return true;
    } else if (value && typeof value === 'object') {
      for (const [name, inner] of Object.entries(value)) pending.push(name, inner);
    }
  }
  return false;
}

/**
 * A backstop: a refused request has still reached the server, so the real control is that
 * clients never send these. New-format link secrets are refused whatever the switches say;
 * `#k=` once the new format is in force. Nothing of the request is echoed or logged.
 */
export function refuseLinkSecrets(req: Request, _res: Response, next: NextFunction): void {
  if (req.path.startsWith('/v1/webhooks/')) return next();
  let body: unknown = req.body;
  if (DISCARDS_LINK.test(req.path) && body && typeof body === 'object') {
    const { link: _discarded, ...rest } = body as Record<string, unknown>;
    body = rest;
  }
  if (carriesLinkSecret(body, v2Enabled())) {
    return next(new ApiError('forbidden_field', 'A capsule link or key may not be sent to the server.', 400));
  }
  next();
}
