/** Older accounts and capsules, guests, the creation pause, the database guards and the flag combinations. */
import { createHash, randomUUID } from 'node:crypto';
import { buildShareLink, encryptLetter, newCapsuleKey, verifyKeyset } from '../../../../../packages/crypto/src/v2/index.js';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../../env.js';
import { createApp } from '../../app.js';
import { db, pool } from '../../db/client.js';
import { capsules, emailOtpCodes, guestSessions, scheduledActions, users } from '../../db/schema/index.js';
import { systemClock } from '../../lib/clock.js';
import { googleOAuth } from '../auth/index.js';
import { claimGuestSession } from '../guest/index.js';
import { HANDLERS } from '../scheduler/index.js';
import {
  capsuleIds,
  cleanup,
  CURRENT,
  makeAccount,
  PASSWORD,
  registerKeys,
  setFlags,
  trackUser,
  type Account,
} from './test-helpers.js';

const app = createApp(db);
const soon = () => new Date(Date.now() + 10 * 60 * 1000).toISOString();
const code = (res: request.Response) => res.body?.error?.code;
const meta = { platform: 'web' as const, ip: '127.0.0.1', userAgent: 'vitest', deviceName: null };
const OLDER = Buffer.from('older-format-ciphertext').toString('base64');
const newEmail = () => `v2-${randomUUID()}@example.test`;

const post = (who: Account, path: string, body: object = {}, headers: Record<string, string> = CURRENT) =>
  request(app).post(`/v1${path}`).set(who.auth).set(headers).send(body);

const userRow = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0]!;

async function guest() {
  const res = await request(app).post('/v1/guest/sessions').set(CURRENT).expect(201);
  const token = res.body.guestToken as string;
  const [row] = await db
    .select()
    .from(guestSessions)
    .where(eq(guestSessions.tokenHash, createHash('sha256').update(token).digest('hex')));
  const headers = { Authorization: `Bearer ${token}`, ...CURRENT };
  const send = (method: 'post' | 'patch', path: string, body: object = {}) => request(app)[method](`/v1/guest${path}`).set(headers).send(body);
  return { token, sessionId: row?.id, send };
}

async function resetToken(email: string, userId: string): Promise<string> {
  await request(app).post('/v1/auth/password/forgot').send({ email }).expect(200);
  const raw = `reset-${randomUUID()}`;
  await db
    .update(emailOtpCodes)
    .set({ codeHash: createHash('sha256').update(raw).digest('hex') })
    .where(sql`${emailOtpCodes.userId} = ${userId} and ${emailOtpCodes.purpose} = 'password_reset' and ${emailOtpCodes.usedAt} is null`);
  return raw;
}

afterAll(async () => {
  setFlags(false);
  await cleanup();
  await pool.end();
});

describe('flags off: the older behaviour is unchanged', () => {
  beforeAll(() => setFlags(false));

  it('signs up, writes and seals with older data from a client that sends no header', async () => {
    const email = newEmail();
    const res = await request(app)
      .post('/v1/auth/signup')
      .send({ email, password: PASSWORD, displayName: 'Older', masterKeyWrap: OLDER, recoveryKeyWrap: OLDER })
      .expect(201);
    trackUser(res.body.user.id);
    expect((await userRow(res.body.user.id)).cryptoVersion).toBe('legacy');
    const auth = { Authorization: `Bearer ${res.body.tokens.accessToken}` };
    const id = (await request(app).post('/v1/capsules').set(auth).send({ type: 'personal' }).expect(201)).body.capsule.id;
    await request(app).patch(`/v1/capsules/${id}`).set(auth).send({ contentDocEnc: OLDER, ownerKeyWrap: OLDER, unlockAt: soon() }).expect(200);
    await request(app).post(`/v1/capsules/${id}/seal`).set(auth).expect(200);
  });

  it('refuses a new-format link, and allows an older one, when the switch is off', async () => {
    const who = await makeAccount(app, 'legacy');
    const res = await post(who, '/tags', { name: 'https://x/o/t#k2=abc' });
    expect(code(res)).toBe('forbidden_field');
    await post(who, '/tags', { name: 'https://x/c/t#k=abc' }).expect(201);
  });

  it('tells a current client that sends no key that the new format is not on', async () => {
    const res = await request(app).post('/v1/auth/signup').set(CURRENT).send({ email: newEmail(), password: PASSWORD, displayName: 'N' });
    expect(code(res)).toBe('v2_not_enabled');
  });
});

describe('signing up and in while the new format is on', () => {
  beforeAll(() => setFlags(true));

  it('creates a keyless account and refuses any key or older client', async () => {
    const base = { email: newEmail(), password: PASSWORD, displayName: 'New' };
    expect(code(await request(app).post('/v1/auth/signup').send(base))).toBe('client_upgrade_required');
    expect(code(await request(app).post('/v1/auth/signup').set(CURRENT).send({ ...base, masterKeyWrap: OLDER, recoveryKeyWrap: OLDER }))).toBe(
      'forbidden_field',
    );
    const res = await request(app).post('/v1/auth/signup').set(CURRENT).send(base).expect(201);
    trackUser(res.body.user.id);
    expect(res.body.user.cryptoVersion).toBe('none');
    expect((await userRow(res.body.user.id)).masterKeyWrap).toBeNull();
    expect(code(await request(app).post('/v1/auth/login').send({ email: base.email, password: PASSWORD }))).toBe('client_upgrade_required');
    await request(app).post('/v1/auth/login').set(CURRENT).send({ email: base.email, password: PASSWORD }).expect(200);
  });

  it('lets an older app sign in to an older account only', async () => {
    const who = await makeAccount(app, 'legacy');
    const res = await request(app).post('/v1/auth/login').send({ email: who.email, password: PASSWORD }).expect(200);
    expect(res.body.user.masterKeyWrap).toBeTruthy();
  });

  it('applies the same rules to Google sign-up', async () => {
    const email = newEmail();
    const verify = async () => ({ sub: randomUUID(), email, emailVerified: true, name: 'G' });
    await expect(googleOAuth(db, 't', meta, verify, undefined, 0, false)).rejects.toMatchObject({ code: 'client_upgrade_required' });
    setFlags(true, true);
    await expect(googleOAuth(db, 't', meta, verify, undefined, 0, true)).rejects.toMatchObject({ code: 'creation_paused' });
    setFlags(true);
    const created = await googleOAuth(db, 't', meta, verify, undefined, 0, true);
    trackUser(created.user.id);
    expect(created.user.cryptoVersion).toBe('none');
    // An added password protects no key, and an existing one is not replaced through this.
    const auth = { Authorization: `Bearer ${created.tokens.accessToken}` };
    const setInitial = (body: object) => request(app).post('/v1/auth/password/set-initial').set(auth).set(CURRENT).send(body);
    expect(code(await setInitial({ newPassword: PASSWORD, masterKeyWrap: OLDER, recoveryKeyWrap: OLDER }))).toBe('forbidden_field');
    await setInitial({ newPassword: PASSWORD }).expect(200);
    expect(code(await setInitial({ newPassword: 'another long passphrase' }))).toBe('password_already_set');
    expect((await userRow(created.user.id)).masterKeyWrap).toBeNull();
  });
});

describe('an older account’s password', () => {
  const NEXT = 'a different long passphrase';
  const wrap = Buffer.from('re-wrapped-master').toString('base64');

  for (const on of [false, true]) {
    it(`changes only together with the re-wrapped key (switch ${on ? 'on' : 'off'})`, async () => {
      setFlags(on);
      const who = await makeAccount(app, 'legacy');
      const res = await post(who, '/auth/password/change', { currentPassword: PASSWORD, newPassword: NEXT });
      expect(res.status).toBe(422);
      await post(who, '/auth/password/change', { currentPassword: PASSWORD, newPassword: NEXT, masterKeyWrap: wrap }).expect(204);
      expect((await userRow(who.id)).masterKeyWrap!.toString('base64')).toBe(wrap);
    });
  }

  it('resets with the recovery key re-wrapping, or without it keeping the old wraps', async () => {
    setFlags(true);
    const who = await makeAccount(app, 'legacy');
    const first = await resetToken(who.email, who.id);
    const recovery = await request(app).post('/v1/auth/password/reset/recovery-key').send({ token: first }).expect(200);
    expect(recovery.body.recoveryKeyWrap).toBeTruthy();
    await request(app).post('/v1/auth/password/reset').send({ token: first, newPassword: NEXT, masterKeyWrap: wrap }).expect(200);
    expect((await userRow(who.id)).masterKeyWrap!.toString('base64')).toBe(wrap);
    const second = await resetToken(who.email, who.id);
    await request(app).post('/v1/auth/password/reset').send({ token: second, newPassword: PASSWORD }).expect(200);
    expect((await userRow(who.id)).masterKeyWrap!.toString('base64')).toBe(wrap);
  });

  it('never accepts an older wrap for a new-format account, and does not spend the reset link on a refusal', async () => {
    setFlags(true);
    const who = await makeAccount(app, 'v2');
    const change = await post(who, '/auth/password/change', { currentPassword: PASSWORD, newPassword: NEXT, masterKeyWrap: wrap });
    expect(code(change)).toBe('forbidden_field');
    const token = await resetToken(who.email, who.id);
    const send = (body: object, headers: Record<string, string>) => request(app).post('/v1/auth/password/reset').set(headers).send({ token, ...body });
    expect(code(await send({ newPassword: NEXT }, {}))).toBe('client_upgrade_required');
    expect(code(await send({ newPassword: NEXT, masterKeyWrap: wrap }, CURRENT))).toBe('forbidden_field');
    await send({ newPassword: NEXT }, CURRENT).expect(200);
    expect((await userRow(who.id)).masterKeyWrap).toBeNull();
  }, 30_000);
});

describe('database guards hold without the application', () => {
  const bytes = Buffer.from('planted');
  const violated = (promise: Promise<unknown>) => expect(promise).rejects.toThrow();

  it('keeps a new-format account free of older wraps and never downgrades it', async () => {
    const who = await makeAccount(app, 'v2');
    await violated(db.update(users).set({ masterKeyWrap: bytes }).where(eq(users.id, who.id)));
    await violated(db.update(users).set({ recoveryKeyWrap: bytes }).where(eq(users.id, who.id)));
    for (const cryptoVersion of ['legacy', 'none']) {
      await violated(db.update(users).set({ cryptoVersion }).where(eq(users.id, who.id)));
    }
  }, 30_000);

  it('allows an older wrap to be re-written only inside a password change, and never added later', async () => {
    const older = await makeAccount(app, 'legacy');
    await violated(db.update(users).set({ masterKeyWrap: bytes }).where(eq(users.id, older.id)));
    await violated(db.update(users).set({ masterKeyWrap: null }).where(eq(users.id, older.id)));
    const keyless = await makeAccount(app, 'none');
    await violated(db.update(users).set({ cryptoVersion: 'other' }).where(eq(users.id, keyless.id)));
  });

  it('never replaces a capsule’s key wrap', async () => {
    const who = await makeAccount(app, 'legacy');
    const [row] = await db
      .insert(capsules)
      .values({ ownerId: who.id, type: 'personal', publicId: randomUUID().slice(0, 10), ownerKeyWrap: bytes })
      .returning();
    await violated(db.update(capsules).set({ ownerKeyWrap: Buffer.from('other') }).where(eq(capsules.id, row!.id)));
    await violated(db.update(capsules).set({ ownerKeyWrap: null }).where(eq(capsules.id, row!.id)));
  });
});

describe('guest capsules', () => {
  const contentHash = (contentDocEnc: string) => createHash('sha256').update(Buffer.from(contentDocEnc, 'base64')).digest('base64url');

  it('made before the switch stays intact, unclaimable by sign-in, readable, and unlocks', async () => {
    setFlags(false);
    const old = await guest();
    const created = (await old.send('post', '/capsules', { title: 'Before the switch' }).expect(201)).body;
    capsuleIds.push(created.id);
    await old.send('patch', `/capsules/${created.id}`, { contentDocEnc: OLDER, unlockAt: soon() }).expect(200);
    await old.send('post', `/capsules/${created.id}/seal`).expect(200);

    const snapshot = async () => ({
      capsule: (await db.select().from(capsules).where(eq(capsules.id, created.id)))[0],
      action: (await db.select().from(scheduledActions).where(eq(scheduledActions.subjectId, created.id)))[0],
    });
    const before = await snapshot();

    setFlags(true);
    const who = await makeAccount(app, 'v2');
    expect(await claimGuestSession(db, who.id, old.token)).toBe(0);
    const claim = await post(who, '/guest/claim', {
      guestToken: old.token,
      wraps: [{ capsuleId: created.id, ownerKeyWrap: Buffer.alloc(65).toString('base64') }],
    });
    expect(code(claim)).toBe('content_format_rejected');
    expect(await snapshot()).toEqual(before);

    const token = created.recipientToken as string;
    expect((await request(app).get(`/v1/r/${token}`).expect(200)).body.status).toBe('locked');
    await HANDLERS.capsule_unlock({ db, clock: systemClock, subjectId: created.id });
    expect((await request(app).get(`/v1/r/${token}`).expect(200)).body.contentDocEnc).toBe(OLDER);
    // An older capsule's replies stay in the older format.
    await request(app).post(`/v1/r/${token}/replies`).send({ bodyEnc: OLDER }).expect(201);
  }, 30_000);

  it('are written only in the new format by a current client once the switch is on', async () => {
    setFlags(true);
    expect(code(await request(app).post('/v1/guest/sessions'))).toBe('client_upgrade_required');
    const g = await guest();
    const created = (await g.send('post', '/capsules', {}).expect(201)).body;
    capsuleIds.push(created.id);
    expect(created.recipientId).toBeTruthy();
    expect(code(await g.send('patch', `/capsules/${created.id}`, { contentDocEnc: OLDER, baseContentSha256: null }))).toBe(
      'content_format_rejected',
    );

    // The browser makes the capsule key; a throwaway keyset is only needed to use the library's writers.
    const owner = await makeAccount(app, 'none');
    const registered = await registerKeys(app, owner.auth);
    const bundle = registered.bundle;
    const keyset = await verifyKeyset(
      registered.created.masterKey,
      {
        chain: bundle.chain.map((s: { state: string; tag: string }) => ({ state: Buffer.from(s.state, 'base64url'), tag: Buffer.from(s.tag, 'base64url') })),
        envelope: Buffer.from(bundle.envelope, 'base64url'),
        wrappedAuthKey: Buffer.from(bundle.wrappedAuthKey, 'base64url'),
      },
      null,
    );
    const keys = { kind: 'v2', masterKey: registered.created.masterKey, keyset } as never;
    const { capsuleKey, ownerKeyWrap } = await newCapsuleKey(keys, created.id);
    const written = await encryptLetter(capsuleKey, created.id, { body: 'guest' }, null);
    await g.send('patch', `/capsules/${created.id}`, { contentDocEnc: written.contentDocEnc, baseContentSha256: null, unlockAt: soon() }).expect(200);
    expect(code(await g.send('patch', `/capsules/${created.id}`, { contentDocEnc: written.contentDocEnc, baseContentSha256: null }))).toBe('stale_write');
    const link = await buildShareLink({ origin: 'https://x.test', token: created.recipientToken, capsuleKey, capsuleId: created.id, recipientId: created.recipientId, passphrase: null });
    expect(code(await g.send('patch', `/capsules/${created.id}`, { title: link }))).toBe('forbidden_field');
    expect(code(await g.send('post', `/capsules/${created.id}/seal`))).toBe('stale_write');
    await g.send('post', `/capsules/${created.id}/seal`, { baseContentSha256: contentHash(written.contentDocEnc) }).expect(200);

    // Claiming moves ownership and the key wrap together, only for every capsule, and only once.
    const claimer = await makeAccount(app, 'v2');
    const wraps = [{ capsuleId: created.id, ownerKeyWrap }];
    expect(code(await post(claimer, '/guest/claim', { guestToken: g.token, wraps: [] }))).toBe('validation_failed');
    expect(code(await post(claimer, '/guest/claim', { guestToken: g.token, wraps: [{ capsuleId: created.id, ownerKeyWrap: OLDER }] }))).toBe(
      'content_format_rejected',
    );
    expect((await post(claimer, '/guest/claim', { guestToken: g.token, wraps }).expect(200)).body.claimed).toEqual([created.id]);
    await post(claimer, '/guest/claim', { guestToken: g.token, wraps }).expect(200);
    expect(code(await post(owner, '/guest/claim', { guestToken: g.token, wraps }))).toBe('guest_session_invalid');
    const [row] = await db.select().from(capsules).where(eq(capsules.id, created.id));
    expect(row!.ownerId).toBe(claimer.id);
  }, 60_000);

  it('cannot claim while the switch is off', async () => {
    setFlags(false);
    const who = await makeAccount(app, 'v2');
    expect(code(await post(who, '/guest/claim', { guestToken: 'x', wraps: [] }))).toBe('v2_not_enabled');
  });
});

describe('creation pause exemption', () => {
  const TESTER = '203.0.113.7';

  it('lets only the listed client address create while paused', async () => {
    const before = { hops: process.env.TRUST_PROXY_HOPS, ips: process.env.TC_PAUSE_EXEMPT_IPS };
    process.env.TRUST_PROXY_HOPS = '1';
    process.env.TC_PAUSE_EXEMPT_IPS = ` ${TESTER} `;
    try {
      const proxied = createApp(db);
      setFlags(true, true);
      const from = (ip: string) => request(proxied).post('/v1/guest/sessions').set(CURRENT).set('X-Forwarded-For', ip);
      expect(code(await from('203.0.113.8'))).toBe('creation_paused');
      await from(TESTER).expect(201);
      // Only the address the proxy wrote counts: one a caller put ahead of it does not.
      expect(code(await from(`${TESTER}, 203.0.113.8`))).toBe('creation_paused');
      const state = await request(proxied).get('/v1/system/protocol').set('X-Forwarded-For', '203.0.113.8').expect(200);
      expect(state.body.creationPaused).toBe(true);
      delete process.env.TC_PAUSE_EXEMPT_IPS;
      expect(code(await from(TESTER))).toBe('creation_paused');
    } finally {
      process.env.TRUST_PROXY_HOPS = before.hops;
      process.env.TC_PAUSE_EXEMPT_IPS = before.ips;
      if (before.hops === undefined) delete process.env.TRUST_PROXY_HOPS;
      if (before.ips === undefined) delete process.env.TC_PAUSE_EXEMPT_IPS;
    }
  });
});

describe('creation pause exemption is only about the pause', () => {
  const TESTER = '203.0.113.21';
  const withExemption = async (run: (proxied: ReturnType<typeof createApp>) => Promise<void>) => {
    const before = { hops: process.env.TRUST_PROXY_HOPS, ips: process.env.TC_PAUSE_EXEMPT_IPS };
    process.env.TRUST_PROXY_HOPS = '1';
    process.env.TC_PAUSE_EXEMPT_IPS = TESTER;
    try {
      await run(createApp(db));
    } finally {
      for (const [name, value] of [['TRUST_PROXY_HOPS', before.hops], ['TC_PAUSE_EXEMPT_IPS', before.ips]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  };

  it('still needs a signed-in account, and an account still needs its permissions', async () => {
    await withExemption(async (proxied) => {
      setFlags(true, true);
      const unsigned = await request(proxied).post('/v1/capsules').set(CURRENT).set('X-Forwarded-For', TESTER).send({ type: 'personal' });
      expect(unsigned.status).toBe(401);
      const older = await makeAccount(proxied, 'legacy');
      const create = await request(proxied).post('/v1/capsules').set(older.auth).set(CURRENT).set('X-Forwarded-For', TESTER).send({ type: 'personal' });
      expect(code(create)).not.toBe('creation_paused');
      expect(create.status).toBeGreaterThanOrEqual(400);
    });
  });

  it('is off unless listed, and changes nothing when both switches are off', async () => {
    expect(process.env.TC_PAUSE_EXEMPT_IPS).toBeUndefined();
    setFlags(false, false);
    const res = await request(app).get('/v1/system/protocol').expect(200);
    expect(res.body).toMatchObject({ v2: false, creationPaused: false });
  });

  it('keeps the rate limit for the exempt address', async () => {
    await withExemption(async (proxied) => {
      setFlags(true, true);
      const statuses: number[] = [];
      for (let i = 0; i < 22; i += 1) {
        statuses.push((await request(proxied).post('/v1/guest/sessions').set(CURRENT).set('X-Forwarded-For', TESTER)).status);
      }
      expect(statuses.slice(0, 20).every((status) => status === 201)).toBe(true);
      expect(statuses[21]).toBe(429);
    });
  });
});

describe('creation pause', () => {
  for (const v2 of [false, true]) {
    it(`stops new work and nothing else (new format ${v2 ? 'on' : 'off'})`, async () => {
      setFlags(v2);
      const who = await makeAccount(app, v2 ? 'v2' : 'legacy');
      const keyless = await makeAccount(app, 'none');
      const older = await guest();
      const id = v2 ? randomUUID() : (await post(who, '/capsules', { type: 'personal' }).expect(201)).body.capsule.id;
      setFlags(v2, true);

      const signup = await request(app).post('/v1/auth/signup').set(CURRENT).send({ email: newEmail(), password: PASSWORD, displayName: 'P' });
      expect(code(signup)).toBe('creation_paused');
      const paused: [string, 'post' | 'patch', string][] = [
        ['account', 'post', '/capsules'],
        ['account', 'patch', `/capsules/${id}`],
        ['account', 'patch', `/capsules/${id}/owner-key-wrap`],
        ['account', 'post', `/capsules/${id}/duplicate`],
        ['account', 'post', `/capsules/${id}/seal`],
        ['account', 'post', `/capsules/${id}/media/tickets`],
        ['account', 'post', `/media/${randomUUID()}/complete`],
        ['account', 'post', '/guest/claim'],
        ['keyless', 'post', '/auth/password/set-initial'],
        ['keyless', 'post', '/keys'],
        ['guest', 'post', '/guest/sessions'],
        ['guest', 'post', '/guest/capsules'],
        ['guest', 'patch', `/guest/capsules/${randomUUID()}`],
        ['guest', 'post', `/guest/capsules/${randomUUID()}/seal`],
        ['guest', 'post', `/guest/capsules/${randomUUID()}/media/tickets`],
        ['guest', 'post', `/guest/media/${randomUUID()}/complete`],
      ];
      const headers = { account: who.auth, keyless: keyless.auth, guest: { Authorization: `Bearer ${older.token}` } };
      for (const [actor, method, path] of paused) {
        // A keyless account only exists while the new format is on.
        if (!v2 && path === '/keys') continue;
        const res = await request(app)[method](`/v1${path}`).set(headers[actor as keyof typeof headers]).set(CURRENT).send({});
        expect(code(res), `${method} ${path}`).toBe('creation_paused');
        expect(res.status).toBe(503);
      }

      // Reading, signing in, password reset and putting away carry on.
      await request(app).get('/v1/capsules').set(who.auth).set(CURRENT).expect(200);
      await request(app).post('/v1/auth/login').set(CURRENT).send({ email: who.email, password: PASSWORD }).expect(200);
      await request(app).post('/v1/auth/password/forgot').send({ email: who.email }).expect(200);
      await post(who, '/me/export').expect((res) => expect(res.status).toBeLessThan(300));
      if (!v2) {
        await post(who, `/capsules/${id}/trash`).expect(200);
        expect(await claimGuestSession(db, who.id, older.token)).toBe(0);
      }
      setFlags(v2);
    }, 30_000);
  }
});

describe('protocol state', () => {
  it('is public, uncached and follows both switches', async () => {
    for (const [v2, paused] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      setFlags(v2, paused);
      const res = await request(app).get('/v1/system/protocol').expect(200);
      expect(res.body).toEqual({ protocol: '2', v2, creationPaused: paused });
      expect(res.headers['cache-control']).toBe('no-store');
    }
    setFlags(false);
  });
});

describe('scheduled unlocks are not gated', () => {
  it('runs with both switches on', async () => {
    setFlags(false);
    const who = await makeAccount(app, 'legacy');
    const id = (await post(who, '/capsules', { type: 'personal' }).expect(201)).body.capsule.id;
    await request(app).patch(`/v1/capsules/${id}`).set(who.auth).send({ contentDocEnc: OLDER, ownerKeyWrap: OLDER, unlockAt: soon() }).expect(200);
    await post(who, `/capsules/${id}/seal`).expect(200);
    setFlags(true, true);
    await HANDLERS.capsule_unlock({ db, clock: systemClock, subjectId: id });
    const [row] = await db.select().from(capsules).where(eq(capsules.id, id));
    expect(row!.state).toBe('unlocked');
    setFlags(false);
  });
});
