import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import '../../env.js';
import { createApp } from '../../app.js';
import { db, pool } from '../../db/client.js';
import { capsules, entitlements, scheduledActions, users } from '../../db/schema/index.js';

const app = createApp(db);
const createdUserIds: string[] = [];
const createdCapsuleIds: string[] = [];

function uniqueEmail(prefix = 'settings-test'): string {
  return `${prefix}-${randomUUID()}@example.com`;
}

const PASSWORD = 'correct-horse-battery-staple';

async function createUser() {
  const email = uniqueEmail();
  const signupRes = await request(app)
    .post('/v1/auth/signup')
    .send({
      email,
      password: PASSWORD,
      displayName: 'Test User',
      masterKeyWrap: 'dGVzdC1tYXN0ZXIta2V5LXdyYXA=',
      recoveryKeyWrap: 'dGVzdC1yZWNvdmVyeS1rZXktd3JhcA==',
    });
  expect(signupRes.status).toBe(201);
  const userId = signupRes.body.user.id as string;
  createdUserIds.push(userId);
  return { userId, email, accessToken: signupRes.body.tokens.accessToken as string };
}

function authed(token: string) {
  return {
    post: (url: string) => request(app).post(url).set('Authorization', `Bearer ${token}`),
    get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${token}`),
    delete: (url: string) => request(app).delete(url).set('Authorization', `Bearer ${token}`),
  };
}

describe('settings module (T-18)', () => {
  afterAll(async () => {
    for (const id of createdCapsuleIds) {
      await db.delete(capsules).where(eq(capsules.id, id));
    }
    for (const id of createdUserIds) {
      await db.delete(scheduledActions).where(eq(scheduledActions.subjectId, id));
    }
    for (const id of createdUserIds) {
      await db.delete(entitlements).where(eq(entitlements.userId, id));
    }
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await pool.end();
  });

  it('GET /me/storage reports usedBytes/quotaBytes/largest', async () => {
    const { userId, accessToken } = await createUser();
    const [capsule] = await db
      .insert(capsules)
      .values({
        ownerId: userId,
        type: 'personal',
        publicId: randomUUID().slice(0, 8).toUpperCase(),
        state: 'draft',
        sizeBytes: 1024,
      })
      .returning();
    createdCapsuleIds.push(capsule!.id);

    const res = await authed(accessToken).get('/v1/me/storage');
    expect(res.status).toBe(200);
    expect(res.body.usedBytes).toBeGreaterThanOrEqual(1024);
    expect(res.body.quotaBytes).toBe(100 * 1024 * 1024); // free plan default
    expect(res.body.largest.length).toBeGreaterThan(0);
  });

  it('POST /me/avatar returns a signed upload URL and a key scoped to the user', async () => {
    const { userId, accessToken } = await createUser();
    const res = await authed(accessToken).post('/v1/me/avatar').send({ contentType: 'image/png' });
    expect(res.status).toBe(201);
    expect(res.body.uploadUrl).toContain('fake-storage.test');
    expect(res.body.avatarKey).toContain(`avatars/${userId}/`);
  });

  it('POST /me/export dedupes a still-pending job instead of creating a second one', async () => {
    const { accessToken } = await createUser();
    const first = await authed(accessToken).post('/v1/me/export').send({});
    expect(first.status).toBe(202);
    const second = await authed(accessToken).post('/v1/me/export').send({});
    expect(second.status).toBe(202);
    expect(second.body.jobId).toBe(first.body.jobId);
  });
});
