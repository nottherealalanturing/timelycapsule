/**
 * Notice-only email (zero-access stage 1): neither the capsule key in a recipient's link nor their access token
 * may reach a log line, a database row or an outgoing email. Each test submits real-shaped values and then
 * searches everything the server wrote.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../env.js';

const captured = vi.hoisted(() => ({ logs: [] as string[], mail: [] as string[], fail: null as Error | null }));

// The production logger settings, writing somewhere readable, at the most verbose level.
vi.mock('../../logger.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../logger.js')>();
  const { Writable } = await import('node:stream');
  const { default: pino } = await import('pino');
  const stream = new Writable({ write(chunk, _enc, done) { captured.logs.push(String(chunk)); done(); } });
  return { ...actual, logger: pino({ ...actual.loggerOptions, level: 'trace' }, stream) };
});

// Exactly what would be handed to the email provider.
vi.mock('../email/get-adapter.js', () => ({
  getEmailAdapter: () => ({
    send: async (message: unknown) => {
      if (captured.fail) throw captured.fail;
      captured.mail.push(JSON.stringify(message));
      return { providerId: `test-${captured.mail.length}` };
    },
  }),
}));

const { createApp } = await import('../../app.js');
const { db, pool } = await import('../../db/client.js');
const { capsules, users } = await import('../../db/schema/index.js');

const PASSWORD = 'correct-horse-battery-staple';
const KEY = `CANARYKEY${randomBytes(24).toString('base64url')}`;
const userIds: string[] = [];

let app: ReturnType<typeof createApp>;
let auth: { Authorization: string };
let capsuleId: string;
let recipientId: string;
let token: string;
let link: string;

/** Every row of every table, as text. */
async function everyRow(): Promise<string> {
  const tables = await db.execute<{ name: string }>(
    sql`select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema')`,
  );
  const dumps: string[] = [];
  for (const { name } of tables.rows) {
    const rows = await db.execute<{ row: string }>(sql.raw(`select t::text as row from ${name} t`));
    dumps.push(...rows.rows.map((r) => r.row));
  }
  return dumps.join('\n');
}

/** Binary columns print as hex, so look for that form too. */
async function expectNowhere(where: string, ...secrets: string[]): Promise<void> {
  for (const secret of secrets) {
    expect(where).not.toContain(secret);
    expect(where).not.toContain(Buffer.from(secret).toString('hex'));
  }
}

const endpoints = () => [
  `/v1/capsules/${capsuleId}/recipients/${recipientId}/announce`,
  `/v1/capsules/${capsuleId}/recipients/${recipientId}/resend-invite`,
];

beforeAll(async () => {
  app = createApp(db);
  const signup = await request(app)
    .post('/v1/auth/signup')
    .send({ email: `notice-${randomUUID()}@example.com`, password: PASSWORD, displayName: 'Sam Sender', masterKeyWrap: 'd3JhcA==', recoveryKeyWrap: 'd3JhcA==' });
  userIds.push(signup.body.user.id as string);
  auth = { Authorization: `Bearer ${signup.body.tokens.accessToken as string}` };
  const unlockAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const capsule = await request(app).post('/v1/capsules').set(auth).send({ type: 'personal', title: 'For you', unlockAt });
  capsuleId = capsule.body.capsule.id as string;
  const recipient = await request(app)
    .post(`/v1/capsules/${capsuleId}/recipients`)
    .set(auth)
    .set('Idempotency-Key', randomUUID())
    .send({ email: `friend-${randomUUID()}@example.com` });
  expect(recipient.status).toBe(201);
  recipientId = recipient.body.recipient.id as string;
  token = recipient.body.accessToken as string;
  link = `https://timelycapsule.com/c/${token}#k=${KEY}`;
  await db.update(capsules).set({ state: 'sealed', announceOnSeal: true, sealedAt: new Date(), teaser: 'TEASERWORDS' }).where(eq(capsules.id, capsuleId));
});

beforeEach(() => {
  captured.logs.length = 0;
  captured.mail.length = 0;
  captured.fail = null;
});

afterAll(async () => {
  for (const id of userIds) await db.delete(users).where(eq(users.id, id));
  await pool.end();
});

describe('notice-only announce and resend-invite', () => {
  it('sends a notice with no link, token, key or teaser', async () => {
    for (const url of endpoints()) expect((await request(app).post(url).set(auth)).status).toBe(202);

    expect(captured.mail).toHaveLength(2);
    const mail = captured.mail.join('\n');
    await expectNowhere(mail, KEY, token, 'TEASERWORDS', '/c/', '#k');
    expect(mail).toContain('Sam Sender will send you a private link');
  });

  it('discards a link sent by an older page: notice goes out, the page is told, nothing records it', async () => {
    for (const url of endpoints()) {
      const res = await request(app).post(url).set(auth).set('Idempotency-Key', randomUUID()).send({ link });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('link_not_sent');
      expect(JSON.stringify(res.body)).not.toContain(KEY);
    }
    await new Promise((r) => setTimeout(r, 100)); // the replay cache is written after the response

    expect(captured.mail).toHaveLength(2);
    await expectNowhere(captured.mail.join('\n'), KEY, token);
    expect(captured.logs.join('')).toContain('/announce'); // the requests really were logged
    await expectNowhere(captured.logs.join(''), KEY, token);
    await expectNowhere(await everyRow(), KEY, token);
  });

  it('keeps it out of logs and rows when the request is refused', async () => {
    const [announce] = endpoints() as [string, string];
    const wrong = `/v1/capsules/${capsuleId}/recipients/${randomUUID()}/resend-invite`;
    const statuses = [
      (await request(app).post(announce).send({ link })).status, // not signed in
      (await request(app).post(announce).set('Authorization', 'Bearer nonsense').send({ link })).status,
      (await request(app).post(`/v1/capsules/not-a-uuid/recipients/x/announce`).set(auth).send({ link })).status,
      (await request(app).post(wrong).set(auth).send({ link })).status,
      (await request(app).post(announce).set(auth).set('Content-Type', 'application/json').send(`{"link":"${link}"`)).status,
      (await request(app).post(announce).set(auth).send({ link, padding: 'x'.repeat(200_000) })).status,
    ];
    expect(statuses).toEqual([401, 401, 400, 404, 400, 413]);

    let limited = 0;
    for (let i = 0; i < 65 && limited !== 429; i++) limited = (await request(app).post(announce).set(auth).send({ link })).status;
    expect(limited).toBe(429);

    await expectNowhere(captured.logs.join(''), KEY, token);
    await expectNowhere(await everyRow(), KEY, token);
  });

  it.each([
    ['the email provider rejects the send', async () => { captured.fail = new Error('Resend send failed: rejected'); return async () => {}; }],
    ['the database fails part-way', async () => {
      await db.execute(sql.raw(`create function test_fail_outbound() returns trigger as $$ begin raise exception 'injected failure'; end $$ language plpgsql`));
      await db.execute(sql.raw('create trigger test_fail_outbound before insert on outbound_messages for each row execute function test_fail_outbound()'));
      return async () => { await db.execute(sql.raw('drop function test_fail_outbound() cascade')); };
    }],
  ])('keeps it out of the error report when %s', async (_name, breakIt) => {
    app = createApp(db); // fresh rate limits
    const restore = await breakIt();
    try {
      const res = await request(app).post(endpoints()[1]!).set(auth).send({ link });
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain(KEY);
    } finally {
      await restore();
    }
    expect(captured.logs.join('')).toContain('unhandled error');
    await expectNowhere(captured.logs.join(''), KEY, token);
    await expectNowhere(await everyRow(), KEY, token);
  });
});

describe('recipient access tokens in request logs', () => {
  it('masks the token in the path, the referer and the gate passes, for every reveal request', async () => {
    app = createApp(db);
    const referer = `https://timelycapsule.com/c/${token}`;
    const gate = `GATEPASS${randomBytes(12).toString('hex')}`;
    await request(app).get(`/v1/r/${token}`).set('Referer', referer);
    await request(app).get(`/v1/r/${token}?identityGate=${gate}&placeGate=${gate}`);
    await request(app).get(`/v1/r/${token}/replies`);
    await request(app).post(`/v1/r/${token}/confirm-read`).send({});
    await request(app).post(`/v1/r/${token}/verify`).send({ code: '000000' });
    await request(app).get(`/v1/r/${token}/no-such-thing`);
    await request(app).get(`/V1/R/${token}`); // the router ignores case, so the mask must too

    const logs = captured.logs.join('');
    expect(logs.match(/\/v1\/r\/\[redacted\]/gi)?.length).toBeGreaterThanOrEqual(7);
    await expectNowhere(logs, token, gate);
  });
});
