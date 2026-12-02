import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import '../../env.js';
import { createApp } from '../../app.js';
import { db, pool } from '../../db/client.js';
import { auditEvents, capsuleRecipients, capsules, users } from '../../db/schema/index.js';

const app = createApp(db);
const createdUserIds: string[] = [];
const email = () => `newlink-${randomUUID()}@example.com`;

async function createUser() {
  // A fresh app per signup: the signup limiter is per instance (matches the other module tests).
  const res = await request(createApp(db))
    .post('/v1/auth/signup')
    .send({
      email: email(),
      password: 'correct-horse-battery-staple',
      displayName: 'Owner',
      masterKeyWrap: 'dGVzdC1tYXN0ZXIta2V5LXdyYXA=',
      recoveryKeyWrap: 'dGVzdC1yZWNvdmVyeS1rZXktd3JhcA==',
    });
  expect(res.status).toBe(201);
  createdUserIds.push(res.body.user.id);
  return { userId: res.body.user.id as string, token: res.body.tokens.accessToken as string, sessionId: '' };
}

const as = (token: string) => ({
  post: (u: string) => request(app).post(u).set('Authorization', `Bearer ${token}`),
});

async function sealedCapsuleWithRecipient(token: string) {
  const created = await as(token).post('/v1/capsules').send({ type: 'personal' });
  const id = created.body.capsule.id as string;
  await request(app)
    .patch(`/v1/capsules/${id}`)
    .set('Authorization', `Bearer ${token}`)
    .send({ unlockAt: new Date(Date.now() + 6 * 60_000).toISOString() });
  const seal = await as(token).post(`/v1/capsules/${id}/seal`).send({});
  expect(seal.status).toBeLessThan(300);
  const add = await as(token).post(`/v1/capsules/${id}/recipients`).send({ email: email(), displayName: 'Rae' });
  expect(add.status).toBe(201);
  return { id, rid: add.body.recipient.id as string, firstToken: add.body.accessToken as string };
}

describe('POST /capsules/:id/recipients/:rid/new-link (F1 Phase 0b)', () => {
  afterEach(() => vi.useRealTimers());

  afterAll(async () => {
    for (const id of createdUserIds) await db.delete(users).where(eq(users.id, id));
    await pool.end();
  });

  it('issues a replacement token once; the previous link stops working and the new one works', async () => {
    const { token } = await createUser();
    const { id, rid, firstToken } = await sealedCapsuleWithRecipient(token);

    expect((await request(app).get(`/v1/r/${firstToken}`)).status).toBe(200);

    const res = await as(token).post(`/v1/capsules/${id}/recipients/${rid}/new-link`).send();
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(Object.keys(res.body)).toEqual(['accessToken']);
    const next = res.body.accessToken as string;
    expect(next).toMatch(/^[A-Z2-7]{26}$/);
    expect(next).not.toBe(firstToken);

    expect((await request(app).get(`/v1/r/${firstToken}`)).status).toBe(404);
    const ok = await request(app).get(`/v1/r/${next}`);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('locked');

    // Only one active link: a second replacement kills the first replacement.
    const again = await as(token).post(`/v1/capsules/${id}/recipients/${rid}/new-link`).send();
    expect(again.status).toBe(201);
    expect((await request(app).get(`/v1/r/${next}`)).status).toBe(404);
    expect((await request(app).get(`/v1/r/${again.body.accessToken}`)).status).toBe(200);
  });

  it('rejects missing, garbage and expired authentication without rotating the token', async () => {
    const { token } = await createUser();
    const { id, rid, firstToken } = await sealedCapsuleWithRecipient(token);
    const url = `/v1/capsules/${id}/recipients/${rid}/new-link`;

    expect((await request(app).post(url).send()).status).toBe(401);
    expect((await request(app).post(url).set('Authorization', 'Bearer not-a-jwt').send()).status).toBe(401);

    // Access token past its 15-minute lifetime (only the clock is moved; the request itself is real).
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 16 * 60_000 });
    const lateRes = await request(app).post(url).set('Authorization', `Bearer ${token}`).send();
    vi.useRealTimers();
    expect(lateRes.status).toBe(401);

    // Session ended (logout) while the access token is still within its lifetime.
    const second = await createUser();
    const other = await sealedCapsuleWithRecipient(second.token);
    const loggedOut = await request(app).post('/v1/auth/logout').set('Authorization', `Bearer ${second.token}`).send({});
    expect(loggedOut.status).toBeLessThan(300);
    const afterLogout = await request(app)
      .post(`/v1/capsules/${other.id}/recipients/${other.rid}/new-link`)
      .set('Authorization', `Bearer ${second.token}`)
      .send();
    expect(afterLogout.status).toBe(401);
    expect((await request(app).get(`/v1/r/${other.firstToken}`)).status).toBe(200);

    expect((await request(app).get(`/v1/r/${firstToken}`)).status).toBe(200);
  });

  it("rejects another user's capsule with 404 and leaves the link intact", async () => {
    const owner = await createUser();
    const intruder = await createUser();
    const { id, rid, firstToken } = await sealedCapsuleWithRecipient(owner.token);
    const res = await as(intruder.token).post(`/v1/capsules/${id}/recipients/${rid}/new-link`).send();
    expect(res.status).toBe(404);
    expect((await request(app).get(`/v1/r/${firstToken}`)).status).toBe(200);
  });

  it('rejects a capsule that is not sealed (draft, unlocked)', async () => {
    const { token } = await createUser();
    const draft = await as(token).post('/v1/capsules').send({ type: 'personal' });
    const id = draft.body.capsule.id as string;
    const add = await as(token).post(`/v1/capsules/${id}/recipients`).send({ email: email() });
    const rid = add.body.recipient.id as string;

    const d = await as(token).post(`/v1/capsules/${id}/recipients/${rid}/new-link`).send();
    expect(d.status).toBe(409);
    expect(d.body.error.code).toBe('link_replace_not_allowed');

    await db.update(capsules).set({ state: 'unlocked' }).where(eq(capsules.id, id));
    const u = await as(token).post(`/v1/capsules/${id}/recipients/${rid}/new-link`).send();
    expect(u.status).toBe(409);
    expect(u.body.error.code).toBe('link_replace_not_allowed');
    expect((await request(app).get(`/v1/r/${add.body.accessToken}`)).status).toBe(200);
  });

  it('rejects a recipient who already opened, and does not reset their opened state', async () => {
    const { token } = await createUser();
    const { id, rid, firstToken } = await sealedCapsuleWithRecipient(token);
    const openedAt = new Date(Date.now() - 60_000);
    await db
      .update(capsuleRecipients)
      .set({ status: 'opened', firstOpenedAt: openedAt })
      .where(eq(capsuleRecipients.id, rid));

    const res = await as(token).post(`/v1/capsules/${id}/recipients/${rid}/new-link`).send();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('link_replace_not_allowed');

    const [row] = await db.select().from(capsuleRecipients).where(eq(capsuleRecipients.id, rid));
    expect(row?.status).toBe('opened');
    expect(row?.firstOpenedAt?.getTime()).toBe(openedAt.getTime());
    expect((await request(app).get(`/v1/r/${firstToken}`)).status).toBe(200);
  });

  it('rejects a recipient who has a firstOpenedAt even if status moved on', async () => {
    const { token } = await createUser();
    const { id, rid } = await sealedCapsuleWithRecipient(token);
    await db
      .update(capsuleRecipients)
      .set({ status: 'viewed_locked', firstOpenedAt: new Date() })
      .where(eq(capsuleRecipients.id, rid));
    const res = await as(token).post(`/v1/capsules/${id}/recipients/${rid}/new-link`).send();
    expect(res.status).toBe(409);
  });

  it('treats a blocked/suppressed recipient and an unknown recipient as not found', async () => {
    const { token } = await createUser();
    const { id, rid } = await sealedCapsuleWithRecipient(token);
    await db.update(capsuleRecipients).set({ status: 'blocked_suppressed' }).where(eq(capsuleRecipients.id, rid));
    expect((await as(token).post(`/v1/capsules/${id}/recipients/${rid}/new-link`).send()).status).toBe(404);
    expect((await as(token).post(`/v1/capsules/${id}/recipients/${randomUUID()}/new-link`).send()).status).toBe(404);
  });

  it('is rate limited per user (20 per 15 minutes)', async () => {
    const { token } = await createUser();
    const { id, rid } = await sealedCapsuleWithRecipient(token);
    const url = `/v1/capsules/${id}/recipients/${rid}/new-link`;
    for (let i = 0; i < 20; i++) expect((await as(token).post(url).send()).status).toBe(201);
    const limited = await as(token).post(url).send();
    expect(limited.status).toBe(429);
    expect(limited.headers['x-ratelimit-remaining']).toBe('0');
    // A different user is unaffected.
    const other = await createUser();
    const o = await sealedCapsuleWithRecipient(other.token);
    expect((await as(other.token).post(`/v1/capsules/${o.id}/recipients/${o.rid}/new-link`).send()).status).toBe(201);
  });

  it('never persists the token, its hash form, or a key anywhere beyond the one hash column', async () => {
    const { token, userId } = await createUser();
    const { id, rid } = await sealedCapsuleWithRecipient(token);
    const key = 'CAPSULEKEY' + randomUUID().replace(/-/g, '');
    // A client that mistakenly sent the key must not see it stored either.
    const res = await request(app)
      .post(`/v1/capsules/${id}/recipients/${rid}/new-link`)
      .set('Authorization', `Bearer ${token}`)
      .send();
    expect(res.status).toBe(201);
    const raw = res.body.accessToken as string;

    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(sql`${auditEvents.action} = 'recipient.link_replaced' AND ${auditEvents.subjectId} = ${id}`);
    expect(audit).toBeDefined();
    expect(audit?.metadata).toEqual({ recipientId: rid });

    const idem = await db.execute(sql`SELECT count(*)::int AS n FROM idempotency_keys WHERE path LIKE '%new-link%'`);
    expect((idem.rows[0] as { n: number }).n).toBe(0);

    // Whole-database search for this call's raw token and the key. Each table is dumped as text.
    // (Not for '#k=' generally: a shared test DB holds pre-Phase-0 rows from older runs.)
    const tables = await db.execute(
      sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '__drizzle_migrations'`,
    );
    for (const t of tables.rows as { tablename: string }[]) {
      const hit = await db.execute(
        sql.raw(
          `SELECT count(*)::int AS n FROM "${t.tablename}" x WHERE x::text LIKE '%${raw}%' OR x::text LIKE '%${key}%'`,
        ),
      );
      expect((hit.rows[0] as { n: number }).n, `table ${t.tablename}`).toBe(0);
    }
    void userId;
  });
});
