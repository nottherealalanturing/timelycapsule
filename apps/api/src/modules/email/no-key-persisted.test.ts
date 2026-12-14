import { Writable } from 'node:stream';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { LOG_REDACT_OPTIONS, safeErrSerializer } from '../../logger.js';
import { scrubKeyFragments } from './ledger.js';

const KEY = 'SECRETKEYMATERIAL123_-abc';
const LINK = `https://timelycapsule.com/c/tok123#k=${KEY}`;

describe('F1 phase 0: the recipient key is not persisted or logged', () => {
  it('scrubs key fragments from any ledger payload, at any depth', () => {
    const out = JSON.stringify(scrubKeyFragments({ link: LINK, nested: [{ u: `x ${LINK} y` }, `#k2=${KEY}`, `#p2=${KEY}`] }));
    expect(out).not.toContain(KEY);
    expect(out).toContain('#[redacted]');
  });

  it('sends something-waiting with no link, and records only the sender name', async () => {
    const inserted: unknown[] = [];
    const db = {
      insert: () => ({ values: (v: unknown) => { inserted.push(v); return { returning: async () => [{ id: 'r1', attempts: 0 }] }; } }),
      update: () => ({ set: () => ({ where: async () => undefined }) }),
    };
    const { sendSomethingWaiting } = await import('./service.js');
    const sent: { subject: string; html: string; text: string }[] = [];
    const adapterMod = await import('./get-adapter.js');
    vi.spyOn(adapterMod, 'getEmailAdapter').mockReturnValue({ send: async (m: (typeof sent)[number]) => { sent.push(m); return { providerId: 'p1' }; } } as never);
    await sendSomethingWaiting(db as never, 'a@example.com', { senderName: 'Sam' });
    expect(inserted).toEqual([expect.objectContaining({ payload: { senderName: 'Sam' } })]);
    for (const body of [sent[0]!.html, sent[0]!.text]) {
      expect(body).not.toMatch(/\/c\/|#k|href=|timelycapsule\.com/);
    }
    expect(sent[0]!.text.replace(/\s+/g, ' ')).toContain('Sam will send you a private link');
  });

  it('keeps query parameters out of database error logs but keeps code and constraint', () => {
    const lines: string[] = [];
    const stream = new Writable({ write(c, _e, cb) { lines.push(String(c)); cb(); } });
    const log = pino({ redact: LOG_REDACT_OPTIONS, serializers: { err: (e: unknown) => safeErrSerializer(e) } }, stream);
    const pgErr = Object.assign(new Error(`duplicate key value ${KEY}`), { code: '23505', constraint: 'recipients_pkey', severity: 'ERROR' });
    const err = new DrizzleQueryError('insert into outbound_messages (payload) values ($1)', [LINK], pgErr);
    expect(err.message).toContain(KEY); // proves the unredacted message really would leak
    log.error({ err }, 'boom');
    log.error({ err: pgErr }, 'boom2');
    const all = lines.join('');
    expect(all).not.toContain(KEY);
    expect(all).toContain('23505');
    expect(all).toContain('recipients_pkey');
    // The failed statement stays diagnosable, with placeholders and no values.
    expect(all).toContain('insert into outbound_messages (payload) values ($1)');
  });

  it('never logs pg detail or hint, which quote offending values', () => {
    const lines: string[] = [];
    const stream = new Writable({ write(c, _e, cb) { lines.push(String(c)); cb(); } });
    const log = pino({ serializers: { err: (e: unknown) => safeErrSerializer(e) } }, stream);
    const pgErr = Object.assign(new Error('boom'), { code: '23505', severity: 'ERROR', detail: `Key (email)=(${KEY}) already exists.`, hint: KEY });
    log.error({ err: new DrizzleQueryError('select 1', [], pgErr) }, 'x');
    expect(lines.join('')).not.toContain(KEY);
  });

  it('leaves ordinary errors serialised as before', () => {
    expect((safeErrSerializer(new Error('plain')) as { message: string }).message).toBe('plain');
  });
});
