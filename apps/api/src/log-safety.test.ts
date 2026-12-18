import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import express from 'express';
import pino from 'pino';
import { pinoHttp } from 'pino-http';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { maskEmails } from './lib/log-safety.js';
import { logger, loggerOptions, redactRequestForLog, safeErrorText, safeErrSerializer } from './logger.js';
import { errorHandler } from './middleware/error-handler.js';
import { runAction } from './modules/scheduler/handlers/dispatch.js';

const ADDRESS = 'some.one@example.com';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({ write(c, _e, cb) { lines.push(String(c)); cb(); } });
  return { lines, log: pino(loggerOptions, stream), all: () => lines.join('') };
}

/** An error built to make copying it as awkward as it can be. */
function hostile(): Error {
  const err = new Error(`could not reach ${ADDRESS}`);
  Object.defineProperty(err, 'frozenField', { value: `for ${ADDRESS}`, enumerable: true, writable: false });
  Object.defineProperty(err, 'hidden', { value: ADDRESS, enumerable: false });
  Object.defineProperty(err, 'broken', { get: () => { throw new Error('getter'); }, enumerable: true });
  Object.assign(err, {
    info: Object.freeze({ reply: `550 ${ADDRESS}` }),
    response: Object.defineProperty({}, 'body', { get: () => `to ${ADDRESS}`, enumerable: true }),
    apiKey: 'sk-live-abc',
    note: 'Authorization: Bearer abc.def.ghi at postgres://user:hunter2@db/x',
  });
  return err;
}

describe('describing an error for the log', () => {
  it('copies read-only properties and getters, masks them, and leaves the original untouched', () => {
    const err = hostile();
    const info = (err as unknown as { info: { reply: string } }).info;
    const out = JSON.stringify(safeErrSerializer(err));
    for (const secret of ['some.one', 'sk-live-abc', 'abc.def.ghi', 'hunter2']) expect(out).not.toContain(secret);
    expect(out).toContain('could not reach [email]');
    expect(out).toContain('550 [email]');
    expect(out).toContain('"broken":"[unreadable]"');
    expect(out).not.toContain('hidden');
    expect(info.reply).toBe(`550 ${ADDRESS}`);
    expect(err.message).toContain(ADDRESS);
  });

  it('survives getters for message, stack and cause that throw', () => {
    const err = new Error('x');
    void err.stack; // format the trace first: on Node 20, redefining `stack` after `message` reads the throwing getter
    for (const key of ['stack', 'message', 'cause']) {
      Object.defineProperty(err, key, { get: () => { throw new Error(ADDRESS); } });
    }
    expect(() => safeErrSerializer(err)).not.toThrow();
    expect(safeErrorText(err)).toBe('Error');
  });

  it('keeps nested causes and stops at a circle', () => {
    const inner = new Error(`inner ${ADDRESS}`);
    const outer = new Error('outer', { cause: inner });
    Object.assign(inner, { cause: outer });
    const self: Record<string, unknown> = { name: 'loop' };
    self.self = self;
    Object.assign(outer, { context: self, errors: [outer, new Error('sibling')] });
    const out = safeErrSerializer(outer) as { message: string; stack: string; context: { self: string } };
    expect(out.message).toBe('outer: inner [email]');
    expect(out.stack).toContain('caused by:');
    expect(out.context.self).toBe('[circular]');
    expect(JSON.stringify(out)).toContain('sibling');
  });

  it('falls back to a bare description when nothing can be read', () => {
    const trap = () => { throw new Error(ADDRESS); };
    const err = new Proxy(new Error('x'), { get: trap, getPrototypeOf: trap, ownKeys: trap, has: trap });
    expect(safeErrSerializer(err)).toEqual({ type: 'Error', message: 'error could not be described' });
    expect(() => safeErrorText(err)).not.toThrow();
    const c = capture();
    c.log.error({ err }, 'boom');
    expect(c.all()).toContain('error could not be described');
    expect(c.all()).not.toContain('some.one');
  });

  it('never falls back to the raw error for a database failure', () => {
    const err = new DrizzleQueryError('select $1', [ADDRESS], new Error('x'));
    Object.defineProperty(err, 'name', { get: () => { throw new Error('name'); } });
    expect(JSON.stringify(safeErrSerializer(err))).not.toContain('some.one');
  });
});

describe('finding addresses', () => {
  it.each([
    ['to some.one+x@example.co.uk.', 'to [email].'],
    ['a%40b.com and c@d.org', '[email] and [email]'],
    ['<josé@exämple.de>', '<[email]>'],
    ['pino@9.0.0 and @types/node and user@localhost', 'pino@9.0.0 and @types/node and user@localhost'],
  ])('%s', (input, expected) => expect(maskEmails(input)).toBe(expected));

  // Over the lengths mail systems allow, but accepted by the address validation the app uses.
  it.each([
    `${'a'.repeat(400)}@example.com`,
    `u@${`${'b'.repeat(60)}.`.repeat(5)}com`,
    `u@example.${'c'.repeat(70)}`,
    "o'brien+x_-@xn--bcher-kva.example",
  ])('cuts all of an accepted address: %s', (address) => {
    expect(z.string().email().safeParse(address).success).toBe(true);
    expect(maskEmails(`to <${address}> ok`)).toBe('to <[email]> ok');
    expect(maskEmails(`q=${encodeURIComponent(address)}`)).toBe('q=[email]');
  });

  it('cuts an address with other text stuck to its end', () => {
    expect(maskEmails('to a@b.com-failed')).toBe('to [email]');
    expect(maskEmails('a@b.com2')).toBe('[email]');
  });

  it('takes time in proportion to the text, however it is shaped', () => {
    const shapes = ['a', 'a@', '@', 'a.', 'a@a.', '%40', 'a@-', 'a%40', '%40a.'];
    for (const shape of shapes) {
      const input = shape.repeat(Math.ceil(400_000 / shape.length));
      const started = performance.now();
      maskEmails(input);
      expect(performance.now() - started).toBeLessThan(500);
    }
  });

  it('cuts an enormous error down quickly', () => {
    const err = Object.assign(new Error('a'.repeat(2_000_000)), { body2: new Uint8Array(2_000_000), list: new Array(100_000).fill(ADDRESS) });
    const started = performance.now();
    const out = JSON.stringify(safeErrSerializer(err));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(out.length).toBeLessThan(40_000);
    expect(out).not.toContain('some.one');
  });
});

describe('a failing request or job', () => {
  it('still gets its response when the error is hostile or indescribable', async () => {
    const trap = () => { throw new Error('trap'); };
    const thrown = [
      hostile(),
      new Proxy(new Error('x'), { ownKeys: trap, has: trap, get: trap }),
      Object.defineProperty({}, 'type', { get: trap }),
      null,
    ];
    for (const value of thrown) {
      const app = express();
      app.get('/x', (_req, _res, next) => next(value ?? new Error('null stand-in')));
      app.use(errorHandler);
      const res = await request(app).get('/x');
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('internal_error');
    }
  });

  it('records the failure and re-arms the job, with no address stored or logged', async () => {
    const stored: Record<string, unknown>[] = [];
    const db = {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ attempts: 1 }] }) }) }),
      update: () => ({ set: (v: Record<string, unknown>) => ({ where: async () => { stored.push(v); } }) }),
    };
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const err = hostile();
    await expect(
      runAction(db as never, { now: () => new Date() } as never, { actionId: 'a', subjectId: 's' }, async () => { throw err; }),
    ).rejects.toBe(err);
    logged.mockRestore();
    expect(stored).toEqual([expect.objectContaining({ state: 'pending', attempts: 2, lastError: 'could not reach [email]' })]);
  });
});

describe('searches and the request log', () => {
  function app() {
    const c = capture();
    const server = express();
    // The same serializer the real app gives pino-http.
    server.use(pinoHttp({ logger: c.log, wrapSerializers: false, serializers: { req: (r) => redactRequestForLog(pino.stdSerializers.req(r)), res: pino.stdSerializers.res, err: safeErrSerializer } }));
    server.get(['/v1/search', '/v1/capsules'], (req, res) => res.json({ q: req.query.q }));
    return { ...c, server };
  }

  it.each([
    '/v1/search?q=some.one%40example.com',
    '/v1/search?q=some.one@example.com',
    '/v1/capsules?q=some.one%40&view=active',
    '/v1/search?%71=some.one%40example.com',
    '/v1/search?q=some.one&q=example.com',
  ])('does not log what was typed: %s', async (path) => {
    const { server, all } = app();
    await request(server).get(path).set('Referer', 'https://x.test/find?q=some.one%40example.com');
    expect(all()).not.toContain('some.one');
    expect(all()).toContain('search term omitted');
  });

  it('keeps the rest of an ordinary search, and its length', async () => {
    const { server, all } = app();
    const res = await request(server).get('/v1/capsules?q=holiday&view=archived');
    expect(res.body.q).toBe('holiday'); // the route still receives the term
    const line = JSON.parse(all().trim().split('\n')[0]!) as { req: { url: string; query: Record<string, string> }; res: { statusCode: number } };
    expect(line.req.url).toBe('/v1/capsules?q=[redacted]&view=archived');
    expect(line.req.query).toEqual({ q: '[search term omitted, 7 chars]', view: 'archived' });
    expect(line.res.statusCode).toBe(200);
  });

  it('masks an address sent in any other query parameter', async () => {
    const { server, all } = app();
    await request(server).get('/v1/search?contact=some.one%40example.com');
    expect(all()).not.toContain('some.one');
  });
});

describe('searches and the proxy log', () => {
  const caddyfile = readFileSync(new URL('../../../deploy/oracle/tc-app/Caddyfile', import.meta.url), 'utf8');
  // Caddy's `regexp` filter, applied here the way Caddy applies it.
  const filters = [...caddyfile.matchAll(/^\s*(request>\S+) regexp "\(\?i\)(.+)" "(.+)"$/gm)].map((m) => ({
    field: m[1]!,
    apply: (value: string) => value.replace(new RegExp(m[2]!, 'gi'), m[3]!.replace(/\$\{(\d)\}/g, '$$$1')),
  }));

  it('has a filter for the address and the referer, on the access and error logs', () => {
    expect(filters.map((f) => f.field)).toEqual(['request>uri', 'request>headers>Referer', 'request>uri', 'request>headers>Referer']);
  });

  it('removes search terms and addresses', () => {
    for (const { apply } of filters) {
      for (const url of [
        '/v1/search?q=some.one%40example.com',
        '/v1/search?q=some.one/x@example.com',
        '/v1/capsules?view=a&q=some.one',
        '/v1/search?%71=some.one%40example.com',
        '/v1/x?contact=some.one%40example.com&n=1',
        '/v1/blocks/some.one%40example.com',
      ]) {
        expect(apply(url)).not.toContain('some.one');
      }
      expect(apply('/v1/capsules?view=archived&q=x&limit=5')).toBe('/v1/capsules?view=archived&q=[redacted]&limit=5');
      expect(apply('/v1/capsules?view=archived')).toBe('/v1/capsules?view=archived');
    }
  });
});
