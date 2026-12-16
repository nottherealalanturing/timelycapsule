import pino from 'pino';
import {
  causeChain,
  describeError,
  isError,
  maskEmails,
  maskString,
  read,
  redactQuery,
  redactUrlQuery,
  UNDESCRIBABLE,
} from './lib/log-safety.js';

export { maskEmails };

// `pino-http` (app.ts) logs every request/response through this same
// instance via `.child()` — pino's own `redact` is root-level config that
// every child inherits, so this is the one place to set it rather than
// pino-http's own options. Without it, pino-http's default req serializer
// writes every header verbatim, including `Authorization: Bearer <token>`
// and `Cookie` — real credentials, in plaintext, on every request line.
// Exported (not inlined below) so the redaction test can build a second,
// stream-capturing instance from the exact same config rather than a
// hand-copied one that could quietly drift from what production runs.
export const LOG_REDACT_OPTIONS = {
  paths: ['req.headers.authorization', 'req.headers.cookie'],
  censor: '[Redacted]',
};

// Postgres' own metadata. Never `detail`, `where`, `hint` or `message`: for a unique or type error they quote
// the offending value ("Key (email)=(a@b) already exists", "invalid input syntax ... \"<value>\"").
const DB_FIELDS = ['code', 'constraint', 'table', 'column', 'schema', 'severity', 'routine', 'dataType', 'position'] as const;

/** drizzle's DrizzleQueryError carries the SQL with `$n` placeholders in `.query`, and the values in `.params`. */
const SQL_MAX = 400;

/**
 * Database errors must never reach the logs with their query parameters: drizzle's DrizzleQueryError
 * message is `Failed query: <sql>\nparams: <values>`, and the values can be capsule keys or links.
 * For any error that is, or wraps, a DB error, keep only type, name and Postgres' own metadata.
 */
export function safeErrSerializer(err: unknown): unknown {
  try {
    const chain = causeChain(err);
    const isDb = (e: Error) => e.name === 'DrizzleQueryError' || 'params' in e || 'severity' in e || 'constraint' in e;
    if (!chain.some(isDb)) return describeError(err, maskPathToken);
    const type = read(read(err, 'constructor'), 'name') ?? read(err, 'name');
    const out: Record<string, unknown> = { type, message: 'database error (details redacted)' };
    for (const e of chain) {
      for (const f of DB_FIELDS) {
        const v = read(e, f);
        if (typeof v === 'string' && !(f in out)) out[f] = v;
      }
    }
    // The statement text (placeholders only) tells you which query failed. Drop it if anything value-like
    // slipped in, such as a key fragment from raw SQL.
    for (const e of chain) {
      const q = read(e, 'query');
      if (typeof q === 'string' && !/#(?:k|k2|p2)=/.test(q)) {
        out.query = maskString(q.slice(0, SQL_MAX), maskPathToken);
        break;
      }
    }
    return out;
  } catch {
    // Whatever went wrong, say that there was an error rather than risk writing what is in it.
    return { ...UNDESCRIBABLE };
  }
}

/** The text of a failure that is safe to store: no query parameters, links or addresses. Never throws. */
export function safeErrorText(err: unknown): string {
  try {
    if (!isError(err)) return maskString(String(err), maskPathToken);
    const safe = safeErrSerializer(err) as { message?: unknown; type?: unknown };
    if (typeof safe.message === 'string' && safe.message) return safe.message;
    return typeof safe.type === 'string' ? safe.type : UNDESCRIBABLE.message;
  } catch {
    return UNDESCRIBABLE.message;
  }
}

/**
 * A recipient's access token is part of the path (`/v1/r/<token>`; `/c/<token>` and `/o/<token>`
 * in a referer), and reset and guest tokens travel in query strings. A link's key fragment is never
 * sent by a browser, so one appearing here is a mistake elsewhere and is cut all the same.
 */
export function maskPathToken(value: string): string {
  return value
    .replace(/((?:#|%23)(?:k|k2|p2)(?:=|%3D))[^\s"'<>]*/gi, '$1[redacted]')
    .replace(/(\/(?:r|c|o)\/)[^/?#\s"'%]+/gi, '$1[redacted]')
    // A blocked sender's address is the last part of its path, percent-encoded or not.
    .replace(/(\/blocks\/)[^/?#\s"']+/gi, '$1[redacted]')
    .replace(/([?&](?:placeGate|identityGate|token|guestToken)=)[^&#\s"']+/gi, '$1[redacted]');
}

interface LoggedRequest {
  url?: string;
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  headers?: Record<string, unknown>;
}

const logUrl = (url: string) => maskEmails(maskPathToken(redactUrlQuery(url)));

/**
 * pino-http's request serializer, after the standard one: tokens, gate passes, search terms and addresses are taken
 * out here, before there is a log line at all. If that fails, only the method is logged.
 */
export function redactRequestForLog<T extends LoggedRequest>(req: T): T {
  try {
    const hide = (bag: Record<string, unknown> | undefined, keys: string[]) =>
      bag && Object.fromEntries(Object.entries(bag).map(([k, v]) => [k, keys.includes(k) ? '[redacted]' : v]));
    const referer = req.headers?.referer;
    return {
      ...req,
      url: typeof req.url === 'string' ? logUrl(req.url) : req.url,
      params: hide(req.params, ['token', 'email']),
      query: req.query && redactQuery(req.query, ['placeGate', 'identityGate', 'token', 'guestToken']),
      headers: typeof referer === 'string' ? { ...req.headers, referer: logUrl(referer) } : req.headers,
    };
  } catch {
    return { method: read(req, 'method') } as unknown as T;
  }
}

/** What makes a log line safe, shared with the tests that read the lines back. */
export const loggerOptions = {
  serializers: { err: (e: unknown) => safeErrSerializer(e) },
  redact: LOG_REDACT_OPTIONS,
};

export const logger = pino({
  ...loggerOptions,
  level: process.env.LOG_LEVEL ?? 'info',
  transport:
    process.env.NODE_ENV === 'production'
      ? undefined
      : { target: 'pino-pretty', options: { colorize: true } },
});
