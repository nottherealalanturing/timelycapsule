import pino from 'pino';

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

/** Another library's error message may quote a URL, so tokens and links are cut from it too. */
function maskErrorText<T>(serialized: T): T {
  if (!serialized || typeof serialized !== 'object') return serialized;
  const out = serialized as unknown as Record<string, unknown>;
  for (const field of ['message', 'stack']) {
    if (typeof out[field] === 'string') out[field] = maskPathToken(out[field]);
  }
  return serialized;
}

/**
 * Database errors must never reach the logs with their query parameters: drizzle's DrizzleQueryError
 * message is `Failed query: <sql>\nparams: <values>`, and the values can be capsule keys or links.
 * For any error that is, or wraps, a DB error, keep only type, name and Postgres' own metadata.
 */
export function safeErrSerializer(err: unknown): unknown {
  if (!(err instanceof Error)) return maskErrorText(pino.stdSerializers.err(err as Error));
  const chain: Error[] = [];
  for (let e: unknown = err; e instanceof Error && chain.length < 5; e = (e as { cause?: unknown }).cause) chain.push(e);
  const isDb = (e: Error) => e.name === 'DrizzleQueryError' || 'params' in e || 'severity' in e || 'constraint' in e;
  if (!chain.some(isDb)) return maskErrorText(pino.stdSerializers.err(err));
  const out: Record<string, unknown> = { type: err.constructor?.name ?? err.name, message: 'database error (details redacted)' };
  for (const e of chain) {
    for (const f of DB_FIELDS) {
      const v = (e as unknown as Record<string, unknown>)[f];
      if (typeof v === 'string' && !(f in out)) out[f] = v;
    }
  }
  // The statement text (placeholders only) tells you which query failed. Drop it if anything value-like
  // slipped in, such as a key fragment from raw SQL.
  for (const e of chain) {
    const q = (e as { query?: unknown }).query;
    if (typeof q === 'string' && !/#(?:k|k2|p2)=/.test(q)) { out.query = q.slice(0, SQL_MAX); break; }
  }
  return out;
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
    .replace(/([?&](?:placeGate|identityGate|token|guestToken)=)[^&#\s"']+/gi, '$1[redacted]');
}

interface LoggedRequest {
  url?: string;
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  headers?: Record<string, unknown>;
}

/** pino-http's request serializer, after the standard one: the token and gate passes never reach a log line. */
export function redactRequestForLog<T extends LoggedRequest>(req: T): T {
  const hide = (bag: Record<string, unknown> | undefined, keys: string[]) =>
    bag && Object.fromEntries(Object.entries(bag).map(([k, v]) => [k, keys.includes(k) ? '[redacted]' : v]));
  const referer = req.headers?.referer;
  return {
    ...req,
    url: typeof req.url === 'string' ? maskPathToken(req.url) : req.url,
    params: hide(req.params, ['token']),
    query: hide(req.query, ['placeGate', 'identityGate', 'token', 'guestToken']),
    headers: typeof referer === 'string' ? { ...req.headers, referer: maskPathToken(referer) } : req.headers,
  };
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
