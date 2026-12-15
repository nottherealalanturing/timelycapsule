/** Changing account keys: replacement, cancellation, Google re-authentication, retries and the emails sent. */
import { randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../env.js';
import {
  buildAuthKeyReplacement,
  buildRecoveryRotation,
  createKeyset,
  openKeysetWithRecoveryKey,
  verifyKeyset,
  type KeysetUpload,
} from '../../../../../packages/crypto/src/v2/index.js';
import { createApp } from '../../app.js';
import { db, pool } from '../../db/client.js';
import { emailOtpCodes, keyNonces, keysetPending, keysets, keysetStates, outboundMessages, users } from '../../db/schema/index.js';
import { cleanup, CURRENT, makeAccount, PASSWORD, registerKeys, setFlags, trackUser, type Account } from './test-helpers.js';

const state = vi.hoisted(() => ({
  sent: [] as { to: string; subject: string; html: string; text: string }[],
  failSends: false,
  jwks: undefined as unknown,
}));

// The real Google verifier, pointed at a key made here instead of Google's.
vi.mock('../auth/google.js', async (original) => {
  const actual = await original<typeof import('../auth/google.js')>();
  return { ...actual, verifyGoogleIdToken: (token: string) => actual.verifyGoogleIdToken(token, state.jwks as never) };
});
vi.mock('../email/get-adapter.js', () => ({
  getEmailAdapter: () => ({
    send: async (message: { to: string; subject: string; html: string; text: string }) => {
      if (state.failSends) throw new Error('provider down');
      state.sent.push(message);
      return { providerId: null };
    },
  }),
}));

const app = createApp(db);
const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const code = (res: request.Response) => res.body?.error?.code;
const post = (who: Account, path: string, body: object = {}) => request(app).post(`/v1${path}`).set(who.auth).set(CURRENT).send(body);
const get = (who: Account, path: string) => request(app).get(`/v1${path}`).set(who.auth).set(CURRENT);
const del = (who: Account, path: string) => request(app).delete(`/v1${path}`).set(who.auth).set(CURRENT);

const wire = (u: KeysetUpload) => ({ envelope: b64url(u.envelope), wrappedAuthKey: b64url(u.wrappedAuthKey), state: b64url(u.state), tag: b64url(u.tag) });
const decode = (k: { chain: { state: string; tag: string }[]; envelope: string; wrappedAuthKey: string }) => ({
  chain: k.chain.map((s) => ({ state: Buffer.from(s.state, 'base64url'), tag: Buffer.from(s.tag, 'base64url') })),
  envelope: Buffer.from(k.envelope, 'base64url'),
  wrappedAuthKey: Buffer.from(k.wrappedAuthKey, 'base64url'),
});

async function setUp() {
  const who = await makeAccount(app, 'none');
  const { created, bundle } = await registerKeys(app, who.auth);
  const verified = await verifyKeyset(created.masterKey, decode(bundle) as never, null);
  return { who, created, verified };
}

/** The code as the person would read it: from the email. */
async function emailCode(who: Account): Promise<string> {
  state.sent.length = 0;
  await post(who, '/keys/email-code').expect(202);
  return state.sent.find((m) => m.to === who.email)!.text.match(/\b\d{6}\b/)![0];
}

async function challengeFor(who: Account, purpose: 'register' | 'change' = 'change') {
  const c = (await post(who, '/keys/nonce', { purpose }).expect(201)).body;
  return { userId: c.userId as string, nonce: Buffer.from(c.nonce, 'base64url') as Uint8Array };
}

const stage = async (who: Account, upload: KeysetUpload, reauth: object = { password: PASSWORD }) =>
  post(who, '/keys/pending', { upload: wire(upload), reauth, emailCode: await emailCode(who) });

const commit = (who: Account, signature: Uint8Array, newKeySignature: Uint8Array | null) =>
  post(who, '/keys/pending/commit', { signature: b64url(signature), newKeySignature: newKeySignature && b64url(newKeySignature) });

const current = async (who: Account) => (await db.select().from(keysets).where(eq(keysets.userId, who.id)))[0]!;

beforeAll(async () => {
  process.env.GOOGLE_OAUTH_WEB_CLIENT_ID ??= 'keys-test.apps.googleusercontent.com';
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  state.jwks = createLocalJWKSet({ keys: [{ ...jwk, kid: 'k', alg: 'RS256' }] });
  signer = privateKey;
});

let signer: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

async function googleToken(claims: Record<string, unknown>, options: { issuedAt?: number; audience?: string; key?: typeof signer } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ email_verified: true, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k' })
    .setIssuer('https://accounts.google.com')
    .setAudience(options.audience ?? process.env.GOOGLE_OAUTH_WEB_CLIENT_ID!)
    .setIssuedAt(options.issuedAt ?? now)
    .setExpirationTime(now + 3600)
    .sign(options.key ?? signer);
}

async function googleAccount(): Promise<Account & { sub: string }> {
  const sub = randomUUID();
  const email = `v2-g-${sub}@example.test`;
  const res = await request(app)
    .post('/v1/auth/oauth/google')
    .set(CURRENT)
    .send({ idToken: await googleToken({ sub, email }) })
    .expect((r) => expect(r.status).toBeLessThan(300));
  trackUser(res.body.user.id);
  return { sub, id: res.body.user.id, email, auth: { Authorization: `Bearer ${res.body.tokens.accessToken}` } };
}

beforeEach(() => {
  setFlags(true);
  state.failSends = false;
});

afterAll(async () => {
  setFlags(false);
  await cleanup();
  await pool.end();
});

describe('replacing the signing key', () => {
  it('needs both signatures, retires the old key and leaves the recovery key working', async () => {
    const { who, created, verified } = await setUp();
    const challenge = await challengeFor(who);
    const change = await buildAuthKeyReplacement(challenge, created.masterKey, verified, { envelope: created.upload.envelope });
    const before = await current(who);
    expect((await stage(who, change.upload)).status).toBe(201);

    // A refused commit spends neither the nonce nor the pending change.
    expect(code(await commit(who, change.upload.signature, null))).toBe('key_change_rejected');
    expect(code(await commit(who, change.upload.signature, change.upload.signature))).toBe('key_change_rejected');
    expect(code(await commit(who, change.newKeySignature!, change.newKeySignature))).toBe('key_change_rejected');
    expect((await current(who)).epoch).toBe(1);

    expect((await commit(who, change.upload.signature, change.newKeySignature).expect(200)).body.epoch).toBe(2);
    const after = await current(who);
    expect(after.publicKey.equals(before.publicKey)).toBe(false);
    expect(after.wrappedAuthKey.equals(before.wrappedAuthKey)).toBe(false);
    expect(after.envelope.equals(before.envelope)).toBe(true);
    expect(await db.select().from(keysetPending).where(eq(keysetPending.userId, who.id))).toHaveLength(0);

    const bundle = decode((await get(who, '/keys?since=1').expect(200)).body.keyset);
    const second = await verifyKeyset(created.masterKey, bundle as never, verified.pin);
    expect(second.current.epoch).toBe(2);
    await expect(openKeysetWithRecoveryKey(created.recoveryText, bundle as never, verified.pin)).resolves.toBeTruthy();

    // The next change: the retired key no longer authorizes it, the new one does.
    const next = await challengeFor(who);
    const rotation = await buildRecoveryRotation(next, created.masterKey, second, { wrappedAuthKey: bundle.wrappedAuthKey });
    const stale = await buildRecoveryRotation(next, created.masterKey, { ...second, authPrivateKey: verified.authPrivateKey }, { wrappedAuthKey: bundle.wrappedAuthKey });
    expect((await stage(who, stale.change.upload)).status).toBe(201);
    expect(code(await commit(who, stale.change.upload.signature, null))).toBe('key_change_rejected');
    expect((await stage(who, rotation.change.upload)).status).toBe(201);
    expect((await commit(who, rotation.change.upload.signature, null).expect(200)).body.epoch).toBe(3);
    expect(await db.select().from(keysetStates).where(eq(keysetStates.userId, who.id))).toHaveLength(3);
  }, 60_000);

  it('commits once when the same commit arrives twice at the same moment', async () => {
    const { who, created, verified } = await setUp();
    const change = await buildAuthKeyReplacement(await challengeFor(who), created.masterKey, verified, { envelope: created.upload.envelope });
    expect((await stage(who, change.upload)).status).toBe(201);
    const results = await Promise.all([1, 2].map(() => commit(who, change.upload.signature, change.newKeySignature)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await current(who)).epoch).toBe(2);
  }, 30_000);
});

describe('pending changes', () => {
  it('can be cancelled, replaced and left to expire, and change nothing until committed', async () => {
    const { who, created, verified } = await setUp();
    const before = await current(who);
    const challenge = await challengeFor(who);
    const build = () => buildRecoveryRotation(challenge, created.masterKey, verified, { wrappedAuthKey: created.upload.wrappedAuthKey });
    const first = (await build()).change;
    expect((await stage(who, first.upload)).status).toBe(201);
    expect((await get(who, '/keys/pending').expect(200)).body.pending.upload.state).toBe(wire(first.upload).state);

    await del(who, '/keys/pending').expect(204);
    expect((await get(who, '/keys/pending').expect(200)).body.pending).toBeNull();
    expect(code(await commit(who, first.upload.signature, null))).toBe('key_change_rejected');
    await del(who, '/keys/pending').expect(204);
    expect(await current(who)).toEqual(before);

    // A second staged change takes the first one's place.
    expect((await stage(who, first.upload)).status).toBe(201);
    const second = (await build()).change;
    expect((await stage(who, second.upload)).status).toBe(201);
    expect(code(await commit(who, first.upload.signature, null))).toBe('key_change_rejected');

    await db.update(keysetPending).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(keysetPending.userId, who.id));
    expect((await get(who, '/keys/pending').expect(200)).body.pending).toBeNull();
    expect(code(await commit(who, second.upload.signature, null))).toBe('key_change_rejected');

    expect((await stage(who, second.upload)).status).toBe(201);
    await db.update(keyNonces).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(keyNonces.userId, who.id));
    expect(code(await commit(who, second.upload.signature, null))).toBe('key_change_rejected');
    expect(await current(who)).toEqual(before);
  }, 60_000);

  it('accept an emailed code once, and no longer after five wrong guesses', async () => {
    const { who, created, verified } = await setUp();
    const { change } = await buildRecoveryRotation(await challengeFor(who), created.masterKey, verified, { wrappedAuthKey: created.upload.wrappedAuthKey });
    const body = (emailed: string) => ({ upload: wire(change.upload), reauth: { password: PASSWORD }, emailCode: emailed });

    const used = await emailCode(who);
    await post(who, '/keys/pending', body(used)).expect(201);
    expect((await post(who, '/keys/pending', body(used))).status).toBe(400);

    const real = await emailCode(who);
    const wrong = real === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) expect((await post(who, '/keys/pending', body(wrong))).status).toBe(400);
    expect((await post(who, '/keys/pending', body(real))).status).toBe(400);

    const expired = await emailCode(who);
    await db.update(emailOtpCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(emailOtpCodes.userId, who.id));
    expect((await post(who, '/keys/pending', body(expired))).status).toBe(400);
    await post(who, '/keys/pending', body(await emailCode(who))).expect(201);
  }, 60_000);
});

describe('a Google account', () => {
  it('registers keys, retrying after failures without ever ending up half registered', async () => {
    const who = await googleAccount();
    const untouched = async () => {
      expect((await db.select().from(users).where(eq(users.id, who.id)))[0]!.cryptoVersion).toBe('none');
      expect(await db.select().from(keysets).where(eq(keysets.userId, who.id))).toHaveLength(0);
    };
    const upload = async (c: { userId: string; nonce: Uint8Array }) => {
      const created = await createKeyset(c);
      return { upload: wire(created.upload), signature: b64url(created.upload.signature) };
    };

    const first = await upload(await challengeFor(who, 'register'));
    const second = await upload(await challengeFor(who, 'register'));
    // Asking for a new challenge retired the first one.
    expect(code(await post(who, '/keys', first))).toBe('key_change_rejected');
    expect(code(await post(who, '/keys', { ...second, signature: first.signature }))).toBe('key_change_rejected');
    await untouched();
    await db.update(keyNonces).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(keyNonces.userId, who.id));
    expect(code(await post(who, '/keys', second))).toBe('key_change_rejected');
    await untouched();

    const third = await upload(await challengeFor(who, 'register'));
    setFlags(true, true);
    expect(code(await post(who, '/keys', third))).toBe('creation_paused');
    setFlags(false);
    expect(code(await post(who, '/keys', third))).toBe('v2_not_enabled');
    setFlags(true);
    await untouched();
    // The same request succeeds once nothing stands in its way, and only once even when sent twice together.
    const results = await Promise.all([post(who, '/keys', third), post(who, '/keys', third)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await db.select().from(keysetStates).where(eq(keysetStates.userId, who.id))).toHaveLength(1);
  }, 60_000);

  it('authorizes a key change only with a fresh sign-in of its own, naming this challenge', async () => {
    const who = await googleAccount();
    const stranger = await googleAccount();
    const { created, bundle } = await registerKeys(app, who.auth);
    const verified = await verifyKeyset(created.masterKey, decode(bundle) as never, null);

    // Without a challenge there is nothing for the sign-in to name.
    const early = await buildRecoveryRotation({ userId: who.id, nonce: new Uint8Array(32) }, created.masterKey, verified, {
      wrappedAuthKey: created.upload.wrappedAuthKey,
    });
    const anyToken = await googleToken({ sub: who.sub, email: who.email, nonce: 'x' });
    const emailed = await emailCode(who);
    const send = (reauth: object) => post(who, '/keys/pending', { upload: wire(early.change.upload), reauth, emailCode: emailed });
    expect(code(await send({ googleIdToken: anyToken }))).toBe('key_change_rejected');

    const challenge = await challengeFor(who);
    const nonce = b64url(challenge.nonce);
    const { change } = await buildRecoveryRotation(challenge, created.masterKey, verified, { wrappedAuthKey: created.upload.wrappedAuthKey });
    const claims = { sub: who.sub, email: who.email, nonce };
    const otherKey = (await generateKeyPair('RS256')).privateKey;
    const bad = {
      'another Google identity': await googleToken({ ...claims, sub: randomUUID() }),
      'another account’s identity': await googleToken({ ...claims, sub: stranger.sub, email: stranger.email }),
      'no nonce': await googleToken({ sub: who.sub, email: who.email }),
      'another nonce': await googleToken({ ...claims, nonce: b64url(new Uint8Array(32)) }),
      'signed in too long ago': await googleToken(claims, { issuedAt: Math.floor(Date.now() / 1000) - 6 * 60 }),
      'for another app': await googleToken(claims, { audience: 'someone-else' }),
      'not signed by Google': await googleToken(claims, { key: otherKey }),
    };
    const retry = (reauth: object) => post(who, '/keys/pending', { upload: wire(change.upload), reauth, emailCode: emailed });
    for (const [why, googleIdToken] of Object.entries(bad)) {
      expect(code(await retry({ googleIdToken })), why).toBe('invalid_credentials');
    }
    expect(code(await retry({ password: PASSWORD })), 'it has no password').toBe('invalid_credentials');
    expect((await get(who, '/keys/pending')).body.pending).toBeNull();

    // None of the failures used up the emailed code. (That was also the last attempt the rate limit allows.)
    await retry({ googleIdToken: await googleToken(claims) }).expect(201);
    expect((await commit(who, change.upload.signature, null).expect(200)).body.epoch).toBe(2);
  }, 60_000);
});

describe('key-change emails', () => {
  it('carry the one-time code or a plain notice, and nothing else about the keys', async () => {
    const { who, created, verified } = await setUp();
    const challenge = await challengeFor(who);
    const change = await buildAuthKeyReplacement(challenge, created.masterKey, verified, { envelope: created.upload.envelope });
    const rows = async () => db.select().from(outboundMessages).where(eq(outboundMessages.toRef, who.email));

    const emailed = await emailCode(who);
    const codeMail = state.sent.at(-1)!;
    await post(who, '/keys/pending', { upload: wire(change.upload), reauth: { password: PASSWORD }, emailCode: emailed }).expect(201);
    state.sent.length = 0;
    await commit(who, change.upload.signature, null).expect(409);
    expect(state.sent).toHaveLength(0);
    await commit(who, change.upload.signature, change.newKeySignature).expect(200);
    expect(state.sent).toHaveLength(1);
    const notice = state.sent[0]!;

    expect(notice.to).toBe(who.email);
    expect(notice.subject).toBe('Your encryption keys changed');
    expect(codeMail.subject).toBe('Confirm a key change');
    const secrets = [
      created.recoveryText,
      PASSWORD,
      who.auth.Authorization.split(' ')[1]!,
      b64url(created.masterKey),
      Buffer.from(created.masterKey).toString('base64'),
      Buffer.from(created.masterKey).toString('hex'),
      b64url(challenge.nonce),
      b64url(change.upload.signature),
      b64url(change.newKeySignature!),
      ...Object.values(wire(change.upload)),
      ...Object.values(wire(created.upload)),
      who.id,
    ];
    for (const mail of [codeMail, notice]) {
      const whole = `${mail.subject}\n${mail.text}\n${mail.html}`;
      for (const secret of secrets) expect(whole).not.toContain(secret);
      expect(whole).not.toMatch(/https?:\/\/(?!www\.w3\.org)|#(k|k2|p2)=|href=/);
    }
    expect(codeMail.text).toContain(emailed);
    expect(codeMail.subject).not.toContain(emailed);
    expect(notice.text).not.toMatch(/\b\d{6}\b/);
    // The delivery ledger records that mail went out, never what was in it.
    for (const row of await rows()) {
      expect(row.payload).toBeNull();
      expect(JSON.stringify(row)).not.toContain(emailed);
    }
  }, 30_000);

  it('a mail failure does not undo or repeat a committed change', async () => {
    const { who, created, verified } = await setUp();
    const change = await buildAuthKeyReplacement(await challengeFor(who), created.masterKey, verified, { envelope: created.upload.envelope });
    expect((await stage(who, change.upload)).status).toBe(201);
    state.failSends = true;
    expect((await commit(who, change.upload.signature, change.newKeySignature).expect(200)).body.epoch).toBe(2);
    const [failed] = await db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.toRef, who.email), eq(outboundMessages.template, 'keys-changed')));
    expect(failed!.state).toBe('failed');
    // A code that could not be sent leaves nothing usable behind, and asking again works.
    await post(who, '/keys/email-code').expect(202);
    state.failSends = false;
    expect(await emailCode(who)).toMatch(/^\d{6}$/);
  }, 30_000);
});
