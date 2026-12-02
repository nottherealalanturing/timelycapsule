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

const DB_FIELDS = ['code', 'constraint', 'table', 'column', 'schema', 'severity'] as const;

/**
 * Database errors must never reach the logs with their query parameters: drizzle's DrizzleQueryError
 * message is `Failed query: <sql>\nparams: <values>`, and the values can be capsule keys or links.
 * For any error that is, or wraps, a DB error, keep only type, name and Postgres' own metadata.
 */
export function safeErrSerializer(err: unknown): unknown {
  if (!(err instanceof Error)) return pino.stdSerializers.err(err as Error);
  const chain: Error[] = [];
  for (let e: unknown = err; e instanceof Error && chain.length < 5; e = (e as { cause?: unknown }).cause) chain.push(e);
  const isDb = (e: Error) => e.name === 'DrizzleQueryError' || 'params' in e || 'severity' in e || 'constraint' in e;
  if (!chain.some(isDb)) return pino.stdSerializers.err(err);
  const out: Record<string, unknown> = { type: err.constructor?.name ?? err.name, message: 'database error (details redacted)' };
  for (const e of chain) {
    for (const f of DB_FIELDS) {
      const v = (e as unknown as Record<string, unknown>)[f];
      if (typeof v === 'string' && !(f in out)) out[f] = v;
    }
  }
  return out;
}

export const logger = pino({
  serializers: { err: (e: unknown) => safeErrSerializer(e) },
  level: process.env.LOG_LEVEL ?? 'info',
  redact: LOG_REDACT_OPTIONS,
  transport:
    process.env.NODE_ENV === 'production'
      ? undefined
      : { target: 'pino-pretty', options: { colorize: true } },
});
