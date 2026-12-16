/**
 * Building a log-safe copy of something that is not trusted to behave: an error thrown by any library, which may have
 * read-only properties, getters that throw, cycles or enormous strings. Nothing here writes to the value it is given,
 * and `describeError` never throws.
 */

const MAX_DEPTH = 4;
const MAX_NODES = 300;
const MAX_KEYS = 40;
const MAX_CAUSES = 5;
/** Longer strings are cut before being searched, and again after. */
const MAX_IN = 16_000;
const MAX_OUT = 4_000;

/** Property names whose values are never logged, whatever they hold. */
const SENSITIVE =
  /password|passphrase|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|e-?mail|recipient|header|^(params|body|raw|to|from|detail|hint|where)$/i;

const isAsciiAlnum = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const LOCAL_PUNCTUATION = new Set(Array.from("._%+'-", (ch) => ch.charCodeAt(0)));
const isLocal = (c: number) => isAsciiAlnum(c) || c > 127 || LOCAL_PUNCTUATION.has(c);
const isDomain = (c: number) => isAsciiAlnum(c) || c > 127 || c === 45 || c === 46;
/** A dot followed by two letters somewhere in the domain: not only at its end, as other text may be stuck on. */
const HAS_TOP_LEVEL = /\.(?:[A-Za-z]|\P{ASCII}){2}/u;

/**
 * Cuts anything shaped like an email address, percent-encoded or not, however long. It walks outwards from each "@" no
 * further than its neighbours, so the time taken grows in step with the length of the text whatever the text is.
 */
export function maskEmails(value: string): string {
  let out = '';
  let done = 0;
  let previous = 0;
  for (const match of value.matchAll(/@|%40/g)) {
    const at = match.index;
    const domainStart = at + match[0].length;
    // Never back past the "@" before this one: a run of "%40" would otherwise be walked again and again.
    const floor = Math.max(done, previous);
    previous = domainStart;
    if (at < done) continue;
    let start = at;
    while (start > floor && isLocal(value.charCodeAt(start - 1))) start--;
    let end = domainStart;
    while (end < value.length && isDomain(value.charCodeAt(end))) end++;
    while (end > domainStart && (value[end - 1] === '.' || value[end - 1] === '-')) end--;
    const domain = value.slice(domainStart, end);
    if (start === at || domain.startsWith('.') || !HAS_TOP_LEVEL.test(domain)) continue;
    out += `${value.slice(done, start)}[email]`;
    done = end;
  }
  return out + value.slice(done);
}

const BEARER = /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi;
const URL_CREDENTIALS = /:\/\/[^\s/@:]*:[^\s/@]*@/g;

export type Mask = (text: string) => string;

export function maskString(value: string, extra: Mask): string {
  const cut = value.length > MAX_IN ? value.slice(0, MAX_IN) : value;
  const masked = maskEmails(extra(cut.replace(URL_CREDENTIALS, '://[redacted]@').replace(BEARER, 'Bearer [redacted]')));
  return masked.length > MAX_OUT || cut !== value ? `${masked.slice(0, MAX_OUT)}…[truncated]` : masked;
}

/** A property read that cannot throw. */
export function read(value: unknown, key: string): unknown {
  try {
    return (value as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

export function isError(value: unknown): value is Error {
  try {
    return value instanceof Error;
  } catch {
    return false;
  }
}

/** The error and what caused it, stopping at a cycle. */
export function causeChain(err: unknown): Error[] {
  const chain: Error[] = [];
  for (let e = err; isError(e) && chain.length < MAX_CAUSES && !chain.includes(e); e = read(e, 'cause')) chain.push(e);
  return chain;
}

interface Walk {
  mask: Mask;
  ancestors: Set<unknown>;
  nodes: number;
}

function copy(value: unknown, depth: number, walk: Walk): unknown {
  if (typeof value === 'string') return maskString(value, walk.mask);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (!value || typeof value !== 'object') return value;
  if (walk.ancestors.has(value)) return '[circular]';
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return `[binary ${value.byteLength} bytes]`;
  if (depth > MAX_DEPTH || ++walk.nodes > MAX_NODES) return '[omitted]';
  walk.ancestors.add(value);
  try {
    if (isError(value)) return errorShape(value, depth, walk);
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
    if (Array.isArray(value)) return value.slice(0, MAX_KEYS).map((v) => copy(v, depth + 1, walk));
    return properties(value, depth, walk, {});
  } catch {
    return '[unreadable]';
  } finally {
    walk.ancestors.delete(value);
  }
}

/** Own enumerable properties, one at a time, so that one bad getter costs only itself. */
function properties(value: object, depth: number, walk: Walk, out: Record<string, unknown>, skip: string[] = []) {
  for (const key of Object.keys(value).slice(0, MAX_KEYS)) {
    if (skip.includes(key)) continue;
    let next: unknown;
    try {
      const raw = (value as Record<string, unknown>)[key];
      next = SENSITIVE.test(key) && raw != null ? '[redacted]' : copy(raw, depth + 1, walk);
    } catch {
      next = '[unreadable]';
    }
    // `__proto__` as a key would set the copy's prototype instead of a property.
    if (key !== '__proto__') out[maskString(key, walk.mask)] = next;
  }
  return out;
}

const text = (value: unknown, walk: Walk): string => (typeof value === 'string' ? maskString(value, walk.mask) : '');

function errorShape(err: Error, depth: number, walk: Walk): Record<string, unknown> {
  const chain = causeChain(err);
  const type = read(read(err, 'constructor'), 'name') ?? read(err, 'name');
  const out: Record<string, unknown> = {
    type: typeof type === 'string' ? type : 'Error',
    // Causes are joined on, as pino's own serializer does, so the text of the underlying failure is kept.
    message: chain.map((e) => text(read(e, 'message'), walk)).filter(Boolean).join(': '),
    stack: chain.map((e) => text(read(e, 'stack'), walk)).filter(Boolean).join('\ncaused by: '),
  };
  properties(err, depth, walk, out, ['type', 'message', 'stack', 'cause']);
  const nested = read(err, 'errors');
  if (Array.isArray(nested)) out.aggregateErrors = copy(nested, depth + 1, walk);
  return out;
}

export const UNDESCRIBABLE = { type: 'Error', message: 'error could not be described' };

/** A new, plain, masked copy of an error or any other thrown value. */
export function describeError(value: unknown, mask: Mask): unknown {
  try {
    return copy(value, 0, { mask, ancestors: new Set(), nodes: 0 });
  } catch {
    return { ...UNDESCRIBABLE };
  }
}

/** Query parameters that are whatever a person typed: never logged, only measured. */
const FREE_TEXT = new Set(['q']);

const decode = (part: string): string => {
  try {
    return decodeURIComponent(part.replace(/\+/g, ' '));
  } catch {
    return part;
  }
};

const personal = (value: string) => value.includes('@') || value.includes('%40');

function searchSummary(value: unknown): string {
  if (typeof value !== 'string') return '[search term omitted]';
  return `[${personal(value) ? 'email-like ' : ''}search term omitted, ${value.length} chars]`;
}

/** The parsed query, as it may be logged. */
export function redactQuery(query: Record<string, unknown>, hidden: string[]): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(query).map(([key, value]) => {
      const name = maskEmails(key);
      if (FREE_TEXT.has(key.toLowerCase())) return [name, searchSummary(value)];
      if (hidden.includes(key) || personal(JSON.stringify(value) ?? '')) return [name, '[redacted]'];
      return [name, value];
    }),
  );
}

/** The same for the query string still written into a URL. */
export function redactUrlQuery(url: string): string {
  const start = url.indexOf('?');
  if (start < 0) return url;
  const hash = url.indexOf('#', start);
  const end = hash < 0 ? url.length : hash;
  const pairs = url.slice(start + 1, end).split('&').map((pair) => {
    const equals = pair.indexOf('=');
    if (equals < 0) return personal(decode(pair)) ? '[redacted]' : pair;
    const [key, value] = [pair.slice(0, equals), pair.slice(equals + 1)];
    const hide = FREE_TEXT.has(decode(key).toLowerCase()) || personal(decode(value));
    return hide && value ? `${key}=[redacted]` : pair;
  });
  return `${url.slice(0, start + 1)}${pairs.join('&')}${url.slice(end)}`;
}
