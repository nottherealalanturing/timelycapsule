import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import '../../env.js';
import { createApp } from '../../app.js';
import { db, pool } from '../../db/client.js';
import { emailOtpCodes, outboundMessages, sessions, users } from '../../db/schema/index.js';
import { issueChangeEmailCode, issuePasswordResetToken } from './otp.js';

const createdUserIds: string[] = [];
const PASSWORD = 'correct-horse-battery-staple';

function uniqueEmail(prefix = 'account-test'): string {
  return `${prefix}-${randomUUID()}@example.com`;
}

// A fresh app per test — rate-limit buckets live inside authRouter()'s
// closures, so this also isolates each test's rate limits (same pattern as
// auth.test.ts).
async function createUser() {
  const app = createApp(db);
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
  return { app, userId, email, accessToken: signupRes.body.tokens.accessToken as string };
}

function authed(app: ReturnType<typeof createApp>, token: string) {
  return {
    post: (url: string) => request(app).post(url).set('Authorization', `Bearer ${token}`),
    get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${token}`),
  };
}

describe('auth module — password/email change (T-18)', () => {
  afterAll(async () => {
    for (const id of createdUserIds) {
      await db.delete(sessions).where(eq(sessions.userId, id));
    }
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await pool.end();
  });

  it('changes the password, re-wraps the master key, and keeps the current session alive', async () => {
    const { app, userId, accessToken } = await createUser();

    const wrongCurrent = await authed(app, accessToken)
      .post('/v1/auth/password/change')
      .send({ currentPassword: 'nope', newPassword: 'a-new-strong-password', masterKeyWrap: 'bmV3LXdyYXA=' });
    expect(wrongCurrent.status).toBe(401);

    const res = await authed(app, accessToken)
      .post('/v1/auth/password/change')
      .send({ currentPassword: PASSWORD, newPassword: 'a-new-strong-password', masterKeyWrap: 'bmV3LXdyYXA=' });
    expect(res.status).toBe(204);

    // The session used to make the change is still valid afterward.
    const meRes = await authed(app, accessToken).get('/v1/me');
    expect(meRes.status).toBe(200);

    const [userRow] = await db.select().from(users).where(eq(users.id, userId));
    expect(userRow?.masterKeyWrap?.toString('base64')).toBe('bmV3LXdyYXA=');

    const loginRes = await request(app).post('/v1/auth/login').send({ email: meRes.body.user.email, password: 'a-new-strong-password' });
    expect(loginRes.status).toBe(200);
  });

  it('stages a new email, requires the correct code to confirm, and rejects an already-registered address', async () => {
    const owner = await createUser();
    const stranger = await createUser();

    const dupRes = await authed(owner.app, owner.accessToken)
      .post('/v1/me/email/change')
      .send({ newEmail: stranger.email, currentPassword: PASSWORD });
    expect(dupRes.status).toBe(409);

    const newEmail = uniqueEmail('new');
    const requestRes = await authed(owner.app, owner.accessToken)
      .post('/v1/me/email/change')
      .send({ newEmail, currentPassword: PASSWORD });
    expect(requestRes.status).toBe(202);

    const [pending] = await db.select().from(users).where(eq(users.id, owner.userId));
    expect(pending?.pendingEmail).toBe(newEmail);

    const wrongCode = await authed(owner.app, owner.accessToken).post('/v1/me/email/confirm').send({ code: '000000' });
    expect(wrongCode.status).toBe(400);

    const code = await issueChangeEmailCode(db, owner.userId, newEmail);
    const confirmRes = await authed(owner.app, owner.accessToken).post('/v1/me/email/confirm').send({ code });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.user.email).toBe(newEmail);
    expect(confirmRes.body.user.pendingEmail).toBeNull();
  });

  /** A signed-in user with a staged change and the code that confirms it. */
  async function stageChange() {
    const user = await createUser();
    const newEmail = uniqueEmail('new');
    const res = await authed(user.app, user.accessToken).post('/v1/me/email/change').send({ newEmail, currentPassword: PASSWORD });
    expect(res.status).toBe(202);
    const code = await issueChangeEmailCode(db, user.userId, newEmail);
    return { ...user, newEmail, code };
  }

  async function secondDevice(app: ReturnType<typeof createApp>, email: string) {
    const res = await request(app).post('/v1/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return res.body.tokens as { accessToken: string; refreshToken: string };
  }

  function noticesTo(address: string) {
    return db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.toRef, address), eq(outboundMessages.template, 'email-changed')));
  }

  it('tells the old address, once, and only after the change is confirmed', async () => {
    const { app, accessToken, email, newEmail, code } = await stageChange();
    expect(await noticesTo(email)).toHaveLength(0);

    const res = await authed(app, accessToken).post('/v1/me/email/confirm').send({ code });
    expect(res.status).toBe(200);

    expect(await noticesTo(email)).toHaveLength(1);
    expect(await noticesTo(newEmail)).toHaveLength(0);
  });

  it('cancels a password-reset link already sent to the old address', async () => {
    const { app, userId, accessToken, email, code } = await stageChange();
    const resetToken = await issuePasswordResetToken(db, userId, email);

    await authed(app, accessToken).post('/v1/me/email/confirm').send({ code }).expect(200);

    const reset = await request(app).post('/v1/auth/password/reset').send({ token: resetToken, newPassword: 'taken-over-password' });
    expect(reset.status).toBe(400);
  });

  it('signs out every other device and keeps the one that made the change', async () => {
    const { app, accessToken, email, code } = await stageChange();
    const other = await secondDevice(app, email);

    await authed(app, accessToken).post('/v1/me/email/confirm').send({ code }).expect(200);

    expect((await authed(app, accessToken).get('/v1/me')).status).toBe(200);
    expect((await authed(app, other.accessToken).get('/v1/me')).status).toBe(401);
    expect((await request(app).post('/v1/auth/refresh').send({ refreshToken: other.refreshToken })).status).toBe(401);
  });

  it('refuses to confirm an address someone else registered in the meantime, and changes nothing', async () => {
    const { app, userId, accessToken, email, newEmail, code } = await stageChange();
    const other = await secondDevice(app, email);
    const squatter = await request(app).post('/v1/auth/signup').send({
      email: newEmail,
      password: PASSWORD,
      displayName: 'Other Person',
      masterKeyWrap: 'dGVzdC1tYXN0ZXIta2V5LXdyYXA=',
      recoveryKeyWrap: 'dGVzdC1yZWNvdmVyeS1rZXktd3JhcA==',
    });
    expect(squatter.status).toBe(201);
    createdUserIds.push(squatter.body.user.id as string);

    const res = await authed(app, accessToken).post('/v1/me/email/confirm').send({ code });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('email_already_registered');

    const [row] = await db.select().from(users).where(eq(users.id, userId));
    expect(row?.email).toBe(email);
    expect(row?.pendingEmail).toBeNull();
    expect((await authed(app, other.accessToken).get('/v1/me')).status).toBe(200);
    expect(await noticesTo(email)).toHaveLength(0);
  });

  it('accepts a code only for the address it was sent to', async () => {
    const { app, userId, accessToken, email, code } = await stageChange();
    // What two overlapping change requests can leave behind: a live code for one address, another staged.
    await db.update(users).set({ pendingEmail: uniqueEmail('never-verified') }).where(eq(users.id, userId));

    const res = await authed(app, accessToken).post('/v1/me/email/confirm').send({ code });
    expect(res.status).toBe(400);

    const [row] = await db.select().from(users).where(eq(users.id, userId));
    expect(row?.email).toBe(email);
  });

  /** Everything a confirmation may touch, so a test can say none of it moved. */
  async function authState(userId: string) {
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    const codes = await db.select().from(emailOtpCodes).where(eq(emailOtpCodes.userId, userId)).orderBy(emailOtpCodes.id);
    const devices = await db.select().from(sessions).where(eq(sessions.userId, userId)).orderBy(sessions.id);
    return {
      email: user?.email,
      pendingEmail: user?.pendingEmail,
      emailVerifiedAt: user?.emailVerifiedAt,
      codes: codes.map((c) => ({ id: c.id, purpose: c.purpose, usedAt: c.usedAt })),
      sessions: devices.map((d) => ({ id: d.id, revokedAt: d.revokedAt })),
    };
  }

  /** An app on which `before` runs after the code has been checked and before the confirmation transaction opens. */
  function appWithInterleaving(before: () => Promise<unknown>) {
    const wrapped = Object.create(db) as typeof db;
    wrapped.transaction = (async (...args: Parameters<typeof db.transaction>) => {
      await before();
      return db.transaction(...args);
    }) as typeof db.transaction;
    return createApp(wrapped);
  }

  /** A change ready to confirm, with a reset link outstanding and a second device signed in. */
  async function stageChangeWithState() {
    const staged = await stageChange();
    const resetToken = await issuePasswordResetToken(db, staged.userId, staged.email);
    const other = await secondDevice(staged.app, staged.email);
    return { ...staged, resetToken, other };
  }

  it.each([
    ['cancelling the outstanding codes', 'email_otp_codes'],
    ['signing out the other devices', 'sessions'],
  ])('changes nothing at all if %s fails part-way, and the same code still works afterwards', async (_step, table) => {
    const { app, userId, accessToken, email, newEmail, code, other } = await stageChangeWithState();
    const before = await authState(userId);
    const name = `test_fail_${userId.replaceAll('-', '')}`;

    // A real database failure inside the transaction, limited to this account's rows.
    await db.execute(sql.raw(`CREATE FUNCTION ${name}() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$ LANGUAGE plpgsql`));
    try {
      await db.execute(
        sql.raw(`CREATE TRIGGER ${name} BEFORE UPDATE ON ${table} FOR EACH ROW WHEN (NEW.user_id = '${userId}') EXECUTE FUNCTION ${name}()`),
      );
      const res = await authed(app, accessToken).post('/v1/me/email/confirm').send({ code });
      expect(res.status).toBe(500);
    } finally {
      await db.execute(sql.raw(`DROP FUNCTION ${name}() CASCADE`));
    }

    expect(await authState(userId)).toEqual(before);
    expect(await noticesTo(email)).toHaveLength(0);
    expect((await authed(app, other.accessToken).get('/v1/me')).status).toBe(200);

    const retry = await authed(app, accessToken).post('/v1/me/email/confirm').send({ code });
    expect(retry.status).toBe(200);
    expect(retry.body.user.email).toBe(newEmail);
  });

  it('does not apply an address that was replaced between the code check and the confirmation', async () => {
    const { userId, accessToken, email, code, resetToken } = await stageChangeWithState();
    const replacement = uniqueEmail('replacement');
    let before: Awaited<ReturnType<typeof authState>> | undefined;
    const app = appWithInterleaving(async () => {
      await db.update(users).set({ pendingEmail: replacement }).where(eq(users.id, userId));
      before = await authState(userId);
    });

    const res = await authed(app, accessToken).post('/v1/me/email/confirm').send({ code });

    expect(res.status).toBe(400);
    expect(await authState(userId)).toEqual(before);
    expect(await noticesTo(email)).toHaveLength(0);
    await request(app).post('/v1/auth/password/reset').send({ token: resetToken, newPassword: 'still-my-account-pw' }).expect(200);
  });

  it('gives up if the address is claimed between the code check and the confirmation', async () => {
    const { userId, accessToken, email, newEmail, code } = await stageChangeWithState();
    let before: Awaited<ReturnType<typeof authState>> | undefined;
    const app = appWithInterleaving(async () => {
      before = await authState(userId);
      const [claimant] = await db.insert(users).values({ email: newEmail, displayName: 'Other Person', status: 'active' }).returning();
      createdUserIds.push(claimant!.id);
    });

    const res = await authed(app, accessToken).post('/v1/me/email/confirm').send({ code });

    expect(res.status).toBe(409);
    // Only the unusable pending address is dropped; the account, its codes and its sessions are as they were.
    expect(await authState(userId)).toEqual({ ...before, pendingEmail: null });
    expect(await noticesTo(email)).toHaveLength(0);
  });

  it('applies a change once when two confirmations pass the code check together', async () => {
    const { userId, accessToken, email, newEmail, code } = await stageChange();
    let arrived = 0;
    let release!: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    const app = appWithInterleaving(async () => {
      if (++arrived === 2) release();
      await both;
    });

    const results = await Promise.all([1, 2].map(() => authed(app, accessToken).post('/v1/me/email/confirm').send({ code })));

    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect((await authState(userId)).email).toBe(newEmail);
    expect(await noticesTo(email)).toHaveLength(1);
  });
});
