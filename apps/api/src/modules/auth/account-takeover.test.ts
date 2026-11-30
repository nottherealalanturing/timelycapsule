// Pre-registration takeover (G3 audit H1): someone registers a victim's address
// and waits for the victim to arrive through Google.
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import '../../env.js';
import { createApp } from '../../app.js';
import { db, pool } from '../../db/client.js';
import { auditEvents, capsules, emailOtpCodes, oauthAccounts, pushTokens, sessions, users } from '../../db/schema/index.js';
import { AccountChangedError, lockStillUnverified, QUARANTINE_DOMAIN } from './quarantine.js';
import { googleOAuth } from './service.js';

const app = createApp(db);
const userIds: string[] = [];
const capsuleIds: string[] = [];
const meta = { platform: 'web' as const, ip: '203.0.113.7', userAgent: 'vitest-owner', deviceName: null };
const ATTACKER_PASSWORD = 'attacker-chose-this-1';
const uniqueEmail = () => `takeover-${randomUUID()}@example.com`;
const asGoogle = (email: string, sub = randomUUID()) => async () => ({ sub, email, emailVerified: true, name: 'Real Owner' });
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

async function squat(email: string) {
  const res = await request(app)
    .post('/v1/auth/signup')
    .send({ email, password: ATTACKER_PASSWORD, displayName: 'Squatter', masterKeyWrap: 'bWFzdGVy', recoveryKeyWrap: 'cmVjb3Zlcnk=' });
  expect(res.status).toBe(201);
  userIds.push(res.body.user.id);
  return { id: res.body.user.id as string, ...(res.body.tokens as { accessToken: string; refreshToken: string }) };
}

afterAll(async () => {
  if (capsuleIds.length) await db.delete(capsules).where(inArray(capsules.id, capsuleIds));
  if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
  await pool.end();
});

describe('Google sign-in onto an unverified password account', () => {
  it('gives the owner a clean account and leaves the first registrant with nothing that works', async () => {
    const email = uniqueEmail();
    const attacker = await squat(email);
    await db.insert(pushTokens).values({ userId: attacker.id, token: `push-${randomUUID()}`, platform: 'ios' });
    await db.update(users).set({ pendingEmail: uniqueEmail() }).where(eq(users.id, attacker.id));

    const owner = await googleOAuth(db, 'unused', meta, asGoogle(email));
    userIds.push(owner.user.id);

    expect(owner.created).toBe(true);
    expect(owner.user.id).not.toBe(attacker.id);
    expect(owner.user.email).toBe(email);
    expect(owner.user.masterKeyWrap).toBeNull(); // not the registrant's key

    // password
    const login = await request(app).post('/v1/auth/login').send({ email, password: ATTACKER_PASSWORD });
    expect(login.status).toBe(401);
    // refresh token
    const refresh = await request(app).post('/v1/auth/refresh').send({ refreshToken: attacker.refreshToken });
    expect(refresh.status).toBe(401);
    // access token, immediately rather than after 15 minutes
    expect((await request(app).get('/v1/me').set(bearer(attacker.accessToken))).status).toBe(401);
    expect((await request(app).get('/v1/capsules').set(bearer(attacker.accessToken))).status).toBe(401);
    // nothing active is left behind
    expect(await db.select().from(sessions).where(and(eq(sessions.userId, attacker.id), isNull(sessions.revokedAt)))).toEqual([]);
    expect(await db.select().from(emailOtpCodes).where(and(eq(emailOtpCodes.userId, attacker.id), isNull(emailOtpCodes.usedAt)))).toEqual([]);
    expect(await db.select().from(pushTokens).where(and(eq(pushTokens.userId, attacker.id), isNull(pushTokens.invalidAt)))).toEqual([]);
    expect(await db.select().from(oauthAccounts).where(eq(oauthAccounts.userId, attacker.id))).toEqual([]);
    // the owner works
    expect((await request(app).get('/v1/me').set(bearer(owner.tokens.accessToken))).body.user.id).toBe(owner.user.id);
  });

  it('destroys nothing and records how to reverse it', async () => {
    const email = uniqueEmail();
    const first = await squat(email);
    const [draft] = await db.insert(capsules).values({ publicId: randomUUID().slice(0, 8), ownerId: first.id, type: 'personal' }).returning();
    capsuleIds.push(draft!.id);
    const [before] = await db.select().from(users).where(eq(users.id, first.id));

    const owner = await googleOAuth(db, 'unused', meta, asGoogle(email));
    userIds.push(owner.user.id);

    const [after] = await db.select().from(users).where(eq(users.id, first.id));
    expect(after!.passwordHash).toBe(before!.passwordHash);
    expect(after!.masterKeyWrap).toEqual(before!.masterKeyWrap);
    expect(after!.recoveryKeyWrap).toEqual(before!.recoveryKeyWrap);
    expect(after!.status).toBe('suspended');
    expect(after!.emailVerifiedAt).toBeNull();
    expect(after!.email.endsWith(`@${QUARANTINE_DOMAIN}`)).toBe(true);
    const [kept] = await db.select().from(capsules).where(eq(capsules.id, draft!.id));
    expect(kept!.ownerId).toBe(first.id); // neither deleted nor handed to the new account

    const [entry] = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.subjectId, first.id), eq(auditEvents.action, 'account.quarantined_unverified')));
    expect(entry!.metadata).toMatchObject({ originalEmail: email, previousStatus: 'unverified' });
  });

  it('keeps working for the owner on later Google sign-ins', async () => {
    const email = uniqueEmail();
    await squat(email);
    const sub = randomUUID();
    const first = await googleOAuth(db, 'unused', meta, asGoogle(email, sub));
    userIds.push(first.user.id);
    const second = await googleOAuth(db, 'unused', meta, asGoogle(email, sub));
    expect(second.created).toBe(false);
    expect(second.user.id).toBe(first.user.id);
  });

  it('does not let Google sign-in get around a suspension, and changes nothing', async () => {
    const email = uniqueEmail();
    const [suspended] = await db.insert(users).values({ email, displayName: 'Suspended', status: 'suspended', passwordHash: 'h' }).returning();
    userIds.push(suspended!.id);
    await expect(googleOAuth(db, 'unused', meta, asGoogle(email))).rejects.toMatchObject({ status: 403 });
    const rows = await db.select().from(users).where(eq(users.email, email));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(suspended!.id);
  });

  it('is not triggered by an unverified Google email', async () => {
    const email = uniqueEmail();
    const first = await squat(email);
    await expect(
      googleOAuth(db, 'unused', meta, async () => ({ sub: randomUUID(), email, emailVerified: false, name: 'x' })),
    ).rejects.toMatchObject({ status: 401 });
    expect((await request(app).get('/v1/me').set(bearer(first.accessToken))).status).toBe(200);
  });
});

describe('an account that changes while Google sign-in is in progress', () => {
  it('is not suspended if its owner verified it in the meantime: it is linked instead', async () => {
    const email = uniqueEmail();
    const account = await squat(email);
    const [stale] = await db.select().from(users).where(eq(users.id, account.id));
    await db.update(users).set({ emailVerifiedAt: new Date(), status: 'active' }).where(eq(users.id, account.id));
    await expect(db.transaction((tx) => lockStillUnverified(tx as unknown as typeof db, stale!))).rejects.toBeInstanceOf(AccountChangedError);

    // The same moment, through the real flow: verification lands just after the account is read.
    await db.update(users).set({ emailVerifiedAt: null, status: 'unverified' }).where(eq(users.id, account.id));
    let raced = false;
    const racing = new Proxy(db, {
      get(target, property, receiver) {
        if (property === 'transaction' && !raced) {
          return async (...args: Parameters<typeof db.transaction>) => {
            raced = true;
            await target.update(users).set({ emailVerifiedAt: new Date(), status: 'active' }).where(eq(users.id, account.id));
            return target.transaction(...args);
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const result = await googleOAuth(racing, 'unused', meta, asGoogle(email));
    expect(raced).toBe(true);
    expect(result.created).toBe(false);
    expect(result.user.id).toBe(account.id);
    const [after] = await db.select().from(users).where(eq(users.id, account.id));
    expect(after!.status).toBe('active');
    expect(after!.email).toBe(email);
  });

  it('gives one account when the owner signs in twice at the same moment', async () => {
    const email = uniqueEmail();
    await squat(email);
    const sub = randomUUID();
    const results = await Promise.allSettled([
      googleOAuth(db, 'unused', meta, asGoogle(email, sub)),
      googleOAuth(db, 'unused', meta, asGoogle(email, sub)),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    expect(ok.length).toBeGreaterThanOrEqual(1);
    const rows = await db.select().from(users).where(eq(users.email, email));
    expect(rows).toHaveLength(1);
    userIds.push(rows[0]!.id);
    for (const r of ok) expect(r.value.user.id).toBe(rows[0]!.id);
  });
});

describe('revocation reaches access tokens at once', () => {
  it('rejects the old access token after logout', async () => {
    const account = await squat(uniqueEmail());
    expect((await request(app).get('/v1/me').set(bearer(account.accessToken))).status).toBe(200);
    expect((await request(app).post('/v1/auth/logout').set(bearer(account.accessToken)).send({})).status).toBe(204);
    expect((await request(app).get('/v1/me').set(bearer(account.accessToken))).status).toBe(401);
  });
});

describe('creating a first encryption key', () => {
  const body = { newPassword: 'the-account-password', masterKeyWrap: 'bWFzdGVy', recoveryKeyWrap: 'cmVjb3Zlcnk=' };

  async function keyless(passwordSetThroughReset: boolean) {
    const email = uniqueEmail();
    const signedIn = await googleOAuth(db, 'unused', meta, asGoogle(email));
    userIds.push(signedIn.user.id);
    if (passwordSetThroughReset) {
      const { hashPassword } = await import('./password.js');
      await db.update(users).set({ passwordHash: await hashPassword(body.newPassword) }).where(eq(users.id, signedIn.user.id));
    }
    return signedIn.tokens.accessToken;
  }
  const setInitial = (token: string, overrides: Partial<typeof body> = {}) =>
    request(app).post('/v1/auth/password/set-initial').set(bearer(token)).send({ ...body, ...overrides });

  it('works for a Google account with no password', async () => {
    expect((await setInitial(await keyless(false))).status).toBe(200);
  });

  it('works after a reset gave a keyless account a password, but only with that password', async () => {
    const token = await keyless(true);
    expect((await setInitial(token, { newPassword: 'not-that-password' })).status).toBe(401);
    expect((await setInitial(token)).status).toBe(200);
  });

  it('never replaces an existing key', async () => {
    const token = await keyless(false);
    expect((await setInitial(token)).status).toBe(200);
    expect((await setInitial(token, { masterKeyWrap: 'b3RoZXI=' })).status).toBe(409);
  });
});
