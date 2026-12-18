import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import '../../env.js';
import type { FakeStorageAdapter } from './fake-adapter.js';

/** Fails the audit write on demand: the step that comes after the media row in the same request. */
const auditFails = vi.hoisted(() => ({ next: false }));
vi.mock('../../db/audit.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../db/audit.js')>();
  return {
    ...real,
    audit: (...args: Parameters<typeof real.audit>) => {
      if (auditFails.next && args[1].action === 'media.ticket_created') {
        auditFails.next = false;
        return Promise.reject(new Error('audit write failed'));
      }
      return real.audit(...args);
    },
  };
});

const { createApp } = await import('../../app.js');
const { db, pool } = await import('../../db/client.js');
const { capsules, idempotencyKeys, mediaItems, users } = await import('../../db/schema/index.js');
const { getStorageAdapter, resetStorageAdapterForTests } = await import('./get-adapter.js');

const userIds: string[] = [];
const storage = () => getStorageAdapter() as FakeStorageAdapter;
const FILE = { name: 'attachment', mime: 'audio/mp4', sizeBytes: 1024 };

type Ticket = { mediaId: string; uploadId: string; parts: { partNumber: number }[] };
type Caller = ReturnType<typeof caller>;

function caller(app: ReturnType<typeof createApp>, token: string) {
  const bearer = `Bearer ${token}`;
  return {
    post: (url: string) => request(app).post(url).set('Authorization', bearer),
    get: (url: string) => request(app).get(url).set('Authorization', bearer),
    patch: (url: string) => request(app).patch(url).set('Authorization', bearer),
    delete: (url: string) => request(app).delete(url).set('Authorization', bearer),
  };
}

async function account() {
  const app = createApp(db);
  const res = await request(app)
    .post('/v1/auth/signup')
    .send({
      email: `upload-recovery-${randomUUID()}@example.com`,
      password: 'correct-horse-battery-staple',
      displayName: 'Test User',
      masterKeyWrap: 'dGVzdC1tYXN0ZXIta2V5LXdyYXA=',
      recoveryKeyWrap: 'dGVzdC1yZWNvdmVyeS1rZXktd3JhcA==',
    })
    .expect(201);
  userIds.push(res.body.user.id);
  const api = caller(app, res.body.tokens.accessToken);
  const capsuleId = (await api.post('/v1/capsules').send({ type: 'personal' }).expect(201)).body.capsule.id as string;
  await api.patch(`/v1/capsules/${capsuleId}`).send({ unlockAt: new Date(Date.now() + 6 * 60_000).toISOString() }).expect(200);
  return { api, capsuleId, base: '/v1', draft: `/v1/capsules/${capsuleId}` };
}

async function guest() {
  const app = createApp(db);
  const token = (await request(app).post('/v1/guest/sessions').expect(201)).body.guestToken as string;
  const api = caller(app, token);
  const capsuleId = (await api.post('/v1/guest/capsules').send({}).expect(201)).body.id as string;
  await api
    .patch(`/v1/guest/capsules/${capsuleId}`)
    .send({ contentDocEnc: Buffer.from('letter').toString('base64'), unlockAt: new Date(Date.now() + 10 * 60_000).toISOString() })
    .expect(200);
  return { api, capsuleId, base: '/v1/guest', draft: `/v1/guest/capsules/${capsuleId}` };
}

const rowsFor = (capsuleId: string) => db.select().from(mediaItems).where(eq(mediaItems.capsuleId, capsuleId));
const ticketUrl = (capsuleId: string) => `/v1/capsules/${capsuleId}/media/tickets`;
const sendTicket = (api: Caller, capsuleId: string, key: string) => api.post(ticketUrl(capsuleId)).set('Idempotency-Key', key).send(FILE);

async function finish(api: Caller, base: string, ticket: Ticket) {
  storage().setFakePartSize(ticket.uploadId, 1, FILE.sizeBytes);
  return api.post(`${base}/media/${ticket.mediaId}/complete`).send({ parts: [{ partNumber: 1, eTag: 'etag' }] });
}

afterEach(() => {
  auditFails.next = false;
  vi.restoreAllMocks();
});

afterAll(async () => {
  for (const id of userIds) await db.delete(users).where(eq(users.id, id));
  resetStorageAdapterForTests();
  await pool.end();
});

describe('upload tickets and the Idempotency-Key', () => {
  it('does not replay a server error: the same key runs again and makes one row', async () => {
    const { api, capsuleId } = await account();
    const key = randomUUID();
    vi.spyOn(storage(), 'createMultipartUpload').mockRejectedValueOnce(new Error('storage down'));

    await sendTicket(api, capsuleId, key).expect(500);
    expect(await rowsFor(capsuleId)).toHaveLength(0);
    const retried = await sendTicket(api, capsuleId, key).expect(201);
    expect((await rowsFor(capsuleId)).map((r) => r.id)).toEqual([retried.body.mediaId]);
  });

  it('leaves no row behind when a step after the insert fails, so running again cannot duplicate', async () => {
    const { api, capsuleId } = await account();
    const key = randomUUID();
    const abort = vi.spyOn(storage(), 'abortMultipartUpload');
    auditFails.next = true;

    await sendTicket(api, capsuleId, key).expect(500);
    expect(await rowsFor(capsuleId)).toHaveLength(0);
    expect(abort).toHaveBeenCalledTimes(1);
    await sendTicket(api, capsuleId, key).expect(201);
    expect(await rowsFor(capsuleId)).toHaveLength(1);
  });

  it('replays a successful ticket whose reply was lost instead of making a second row', async () => {
    const { api, capsuleId } = await account();
    const key = randomUUID();
    const first = await sendTicket(api, capsuleId, key).expect(201);
    const again = await sendTicket(api, capsuleId, key).expect(201);
    expect(again.body).toEqual(first.body);
    expect(await rowsFor(capsuleId)).toHaveLength(1);
  });

  it('keeps refusing a key whose first request has no outcome yet', async () => {
    const { api, capsuleId } = await account();
    const key = randomUUID();
    await sendTicket(api, capsuleId, key).expect(201);
    await db.update(idempotencyKeys).set({ status: 'in_progress' }).where(eq(idempotencyKeys.key, key));

    const res = await sendTicket(api, capsuleId, key).expect(409);
    expect(res.body.error.code).toBe('idempotency_conflict');
    expect(await rowsFor(capsuleId)).toHaveLength(1);
  });

  it('still replays a server error on routes that did not ask for release', async () => {
    const { api, capsuleId } = await account();
    const ticket = (await sendTicket(api, capsuleId, randomUUID()).expect(201)).body as Ticket;
    const key = randomUUID();
    const complete = vi.spyOn(storage(), 'completeMultipartUpload').mockRejectedValueOnce(new Error('storage down'));
    const send = () => api.post(`/v1/media/${ticket.mediaId}/complete`).set('Idempotency-Key', key).send({ parts: [{ partNumber: 1, eTag: 'etag' }] });

    await send().expect(500);
    await vi.waitFor(async () => {
      const [row] = await db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.key, key), eq(idempotencyKeys.status, 'completed')));
      expect(row).toBeDefined();
    });
    await send().expect(500);
    expect(complete).toHaveBeenCalledTimes(1);
  });
});

describe.each([
  ['signed in', account],
  ['guest', guest],
])('removing uploads and sealing (%s)', (_who, setUp) => {
  const ticketFor = async (s: Awaited<ReturnType<typeof setUp>>) => (await s.api.post(`${s.draft}/media/tickets`).send(FILE).expect(201)).body as Ticket;

  it('removes an incomplete upload, then seals', async () => {
    const s = await setUp();
    const ticket = await ticketFor(s);
    const blocked = await s.api.post(`${s.draft}/seal`).send({}).expect(409);
    expect(blocked.body.error.code).toBe('upload_incomplete');

    await s.api.delete(`${s.base}/media/${ticket.mediaId}`).expect(204);
    await s.api.delete(`${s.base}/media/${ticket.mediaId}`).expect(404);
    expect(await rowsFor(s.capsuleId)).toHaveLength(0);
    await s.api.post(`${s.draft}/seal`).send({}).expect(200);
  });

  it('keeps the row when storage cannot be reached, so the removal can be tried again', async () => {
    const s = await setUp();
    const ticket = await ticketFor(s);
    vi.spyOn(storage(), 'abortMultipartUpload').mockRejectedValueOnce(new Error('storage down'));

    await s.api.delete(`${s.base}/media/${ticket.mediaId}`).expect(500);
    expect(await rowsFor(s.capsuleId)).toHaveLength(1);
    await s.api.delete(`${s.base}/media/${ticket.mediaId}`).expect(204);
  });

  it('deletes the object of an upload that storage finished but the server never recorded', async () => {
    const s = await setUp();
    const ticket = await ticketFor(s);
    const [row] = await rowsFor(s.capsuleId);
    await storage().completeMultipartUpload(row!.storageKey!, ticket.uploadId, [{ partNumber: 1, eTag: 'etag' }]);

    await s.api.delete(`${s.base}/media/${ticket.mediaId}`).expect(204);
    expect(await storage().headObject(row!.storageKey!)).toBeNull();
  });

  it('leaves finished files alone when an unfinished one is removed, and refuses any removal once sealed', async () => {
    const s = await setUp();
    const kept = await ticketFor(s);
    expect((await finish(s.api, s.base, kept)).status).toBe(200);
    const keptRow = (await rowsFor(s.capsuleId))[0]!;
    const half = await ticketFor(s);

    await s.api.delete(`${s.base}/media/${half.mediaId}`).expect(204);
    expect((await rowsFor(s.capsuleId)).map((r) => [r.id, r.status])).toEqual([[kept.mediaId, 'ready']]);
    await s.api.post(`${s.draft}/seal`).send({}).expect(200);

    await s.api.delete(`${s.base}/media/${kept.mediaId}`).expect(409);
    expect(await storage().headObject(keptRow.storageKey!)).not.toBeNull();
    expect(await rowsFor(s.capsuleId)).toHaveLength(1);
    const [capsule] = await db.select().from(capsules).where(eq(capsules.id, s.capsuleId));
    expect(capsule!.sizeBytes).toBe(FILE.sizeBytes);
  });
});
