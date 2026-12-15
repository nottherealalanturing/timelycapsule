/** New-format accounts: keys, replay protection, the capsule lifecycle, files, replies and recipients. */
import { createHash, randomUUID } from 'node:crypto';
import {
  buildAuthKeyReplacement,
  buildRecoveryRotation,
  buildShareLink,
  createKeyset,
  encryptAttachment,
  encryptLetter,
  encryptReply,
  newCapsuleKey,
  sha256,
  verifyKeyset,
  type KeysetUpload,
} from '../../../../../packages/crypto/src/v2/index.js';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../../env.js';
import { createApp } from '../../app.js';
import { db, pool } from '../../db/client.js';
import { capsuleRecipients, capsuleReplies, capsules, emailOtpCodes, keyNonces, mediaItems, users } from '../../db/schema/index.js';
import { getStorageAdapter } from '../media/index.js';
import { HANDLERS } from '../scheduler/index.js';
import { systemClock } from '../../lib/clock.js';
import { b64, b64url, cleanup, CURRENT, makeAccount, PASSWORD, registerKeys, setFlags, type Account } from './test-helpers.js';

const app = createApp(db);
const soon = () => new Date(Date.now() + 10 * 60 * 1000).toISOString();

const wireUpload = (u: KeysetUpload) => ({
  envelope: b64url(u.envelope),
  wrappedAuthKey: b64url(u.wrappedAuthKey),
  state: b64url(u.state),
  tag: b64url(u.tag),
});

const decodeBundle = (wire: { chain: { state: string; tag: string }[]; envelope: string; wrappedAuthKey: string }) => ({
  chain: wire.chain.map((s) => ({ state: Buffer.from(s.state, 'base64url'), tag: Buffer.from(s.tag, 'base64url') })),
  envelope: Buffer.from(wire.envelope, 'base64url'),
  wrappedAuthKey: Buffer.from(wire.wrappedAuthKey, 'base64url'),
});

const post = (who: Account, path: string, body: object = {}) => request(app).post(`/v1${path}`).set(who.auth).set(CURRENT).send(body);
const patch = (who: Account, path: string, body: object) => request(app).patch(`/v1${path}`).set(who.auth).set(CURRENT).send(body);
const get = (who: Account, path: string) => request(app).get(`/v1${path}`).set(who.auth).set(CURRENT);
const code = (res: request.Response) => res.body?.error?.code;
const contentHash = (contentDocEnc: string) => b64url(sha256(Buffer.from(contentDocEnc, 'base64')));

afterAll(async () => {
  setFlags(false);
  await cleanup();
  await pool.end();
});

describe('account keys', () => {
  let account: Account;
  beforeAll(async () => {
    setFlags(true);
    account = await makeAccount(app, 'none');
  }, 30_000);

  it('are unavailable while the switch is off', async () => {
    setFlags(false);
    const res = await post(account, '/keys/nonce', { purpose: 'register' });
    expect(code(res)).toBe('v2_not_enabled');
    setFlags(true);
  });

  it('refuse a malformed, badly signed, or replayed registration', async () => {
    const challenge = (await post(account, '/keys/nonce', { purpose: 'register' }).expect(201)).body;
    const nonce = Buffer.from(challenge.nonce, 'base64url');
    const created = await createKeyset({ userId: challenge.userId, nonce });
    const upload = wireUpload(created.upload);
    const signature = b64url(created.upload.signature);

    expect((await post(account, '/keys', {})).status).toBe(400);
    expect((await post(account, '/keys', { upload, signature, masterKey: 'x' })).status).toBe(400);
    expect(code(await post(account, '/keys', { upload: { ...upload, envelope: upload.envelope.slice(4) }, signature }))).toBe('key_change_rejected');
    const flipped = Buffer.from(created.upload.signature);
    flipped[10]! ^= 1;
    expect(code(await post(account, '/keys', { upload, signature: b64url(flipped) }))).toBe('key_change_rejected');
    // Signed for another account.
    const other = await createKeyset({ userId: randomUUID(), nonce });
    expect(code(await post(account, '/keys', { upload: wireUpload(other.upload), signature: b64url(other.upload.signature) }))).toBe(
      'key_change_rejected',
    );

    await post(account, '/keys', { upload, signature }).expect(201);
    const [row] = await db.select().from(users).where(eq(users.id, account.id));
    expect(row!.cryptoVersion).toBe('v2');
    expect(code(await post(account, '/keys', { upload, signature }))).toBe('key_change_rejected');
    // No route replaces an existing first keyset, even with a fresh nonce.
    const again = (await post(account, '/keys/nonce', { purpose: 'register' }).expect(201)).body;
    const second = await createKeyset({ userId: again.userId, nonce: Buffer.from(again.nonce, 'base64url') });
    expect(code(await post(account, '/keys', { upload: wireUpload(second.upload), signature: b64url(second.upload.signature) }))).toBe(
      'key_change_rejected',
    );
  });

  it('refuses an expired nonce', async () => {
    const who = await makeAccount(app, 'none');
    const challenge = (await post(who, '/keys/nonce', { purpose: 'register' }).expect(201)).body;
    await db.update(keyNonces).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(keyNonces.userId, who.id));
    const created = await createKeyset({ userId: challenge.userId, nonce: Buffer.from(challenge.nonce, 'base64url') });
    const res = await post(who, '/keys', { upload: wireUpload(created.upload), signature: b64url(created.upload.signature) });
    expect(code(res)).toBe('key_change_rejected');
  });

  it('change only with a fresh sign-in, an emailed code and the current key, once', async () => {
    const who = await makeAccount(app, 'none');
    const { created, bundle } = await registerKeys(app, who.auth);
    const verified = await verifyKeyset(created.masterKey, decodeBundle(bundle), null);
    const setCode = async () => {
      await post(who, '/keys/email-code').expect(202);
      await db
        .update(emailOtpCodes)
        .set({ codeHash: createHash('sha256').update('123456').digest('hex') })
        .where(and(eq(emailOtpCodes.userId, who.id), eq(emailOtpCodes.purpose, 'key_change')));
      return '123456';
    };
    const nonceFor = async () => {
      const c = (await post(who, '/keys/nonce', { purpose: 'change' }).expect(201)).body;
      return { userId: c.userId as string, nonce: Buffer.from(c.nonce, 'base64url') };
    };

    const challenge = await nonceFor();
    const { change } = await buildRecoveryRotation(challenge, created.masterKey, verified, { wrappedAuthKey: created.upload.wrappedAuthKey });
    const upload = wireUpload(change.upload);
    const signature = b64url(change.upload.signature);

    const emailCode = await setCode();
    expect(code(await post(who, '/keys/pending', { upload, reauth: { password: 'wrong password entirely' }, emailCode }))).toBe(
      'invalid_credentials',
    );
    expect((await post(who, '/keys/pending', { upload, reauth: { password: PASSWORD }, emailCode: '000000' })).status).toBe(400);
    await post(who, '/keys/pending', { upload, reauth: { password: PASSWORD }, emailCode }).expect(201);
    // Staging alone changes nothing.
    expect((await get(who, '/keys').expect(200)).body.keyset.envelope).toBe(bundle.envelope);

    // A signature from some other key is refused.
    const stranger = await buildAuthKeyReplacement(challenge, created.masterKey, verified, { envelope: created.upload.envelope });
    expect(code(await post(who, '/keys/pending/commit', { signature: b64url(stranger.newKeySignature!), newKeySignature: null }))).toBe(
      'key_change_rejected',
    );
    const commit = { signature, newKeySignature: null };
    expect((await post(who, '/keys/pending/commit', commit).expect(200)).body.epoch).toBe(2);
    expect(code(await post(who, '/keys/pending/commit', commit))).toBe('key_change_rejected');
    // The same upload names a state that is no longer current.
    const again = await setCode();
    expect(code(await post(who, '/keys/pending', { upload, reauth: { password: PASSWORD }, emailCode: again }))).toBe('key_change_rejected');

    const after = (await get(who, '/keys?since=1').expect(200)).body.keyset;
    expect(after.chain).toHaveLength(2);
    await expect(verifyKeyset(created.masterKey, decodeBundle(after), verified.pin)).resolves.toBeTruthy();
  }, 60_000);
});

describe('capsule lifecycle for a new-format account', () => {
  let owner: Account;
  let masterKey: Uint8Array;
  let keysetId: string;
  let capsuleId: string;
  let capsuleKey: Uint8Array;
  let ownerKeyWrap: string;
  let written: Awaited<ReturnType<typeof encryptLetter>>;
  let recipientId: string;
  let token: string;
  let keys: Parameters<typeof newCapsuleKey>[0];

  beforeAll(async () => {
    setFlags(true);
    owner = await makeAccount(app, 'none');
    const registered = await registerKeys(app, owner.auth);
    masterKey = registered.created.masterKey;
    keysetId = registered.created.keysetId;
    keys = { kind: 'v2', masterKey, keyset: await verifyKeyset(masterKey, decodeBundle(registered.bundle), null) } as never;
    capsuleId = (await post(owner, '/capsules', { type: 'personal' }).expect(201)).body.capsule.id;
    ({ capsuleKey, ownerKeyWrap } = await newCapsuleKey(keys, capsuleId));
  }, 60_000);

  it('serves no older wraps', async () => {
    const me = (await get(owner, '/me').expect(200)).body;
    expect(me.user.cryptoVersion).toBe('v2');
    expect(me.user.masterKeyWrap).toBeNull();
    expect(keysetId).toBeTruthy();
  });

  it('accepts only new-format writes that name the current version', async () => {
    const older = Buffer.from('older-format-ciphertext').toString('base64');
    expect(code(await patch(owner, `/capsules/${capsuleId}`, { contentDocEnc: older, baseContentSha256: null }))).toBe('content_format_rejected');
    expect(code(await patch(owner, `/capsules/${capsuleId}`, { ownerKeyWrap: older }))).toBe('content_format_rejected');
    expect(code(await patch(owner, `/capsules/${capsuleId}`, { contentDocEnc: null, baseContentSha256: null }))).toBe('content_format_rejected');
    written = await encryptLetter(capsuleKey, capsuleId, { body: 'a letter' }, null);
    expect(code(await patch(owner, `/capsules/${capsuleId}`, { contentDocEnc: written.contentDocEnc }))).toBe('stale_write');
    await patch(owner, `/capsules/${capsuleId}`, { ownerKeyWrap, contentDocEnc: written.contentDocEnc, baseContentSha256: null }).expect(200);

    const next = await encryptLetter(capsuleKey, capsuleId, { body: 'a second draft' }, written.pin);
    expect(code(await patch(owner, `/capsules/${capsuleId}`, { contentDocEnc: next.contentDocEnc, baseContentSha256: null }))).toBe('stale_write');
    await patch(owner, `/capsules/${capsuleId}`, { contentDocEnc: next.contentDocEnc, baseContentSha256: written.pin.hash }).expect(200);
    written = next;
    // A second wrap never replaces the first.
    const other = await newCapsuleKey(keys, capsuleId);
    expect(code(await patch(owner, `/capsules/${capsuleId}`, { ownerKeyWrap: other.ownerKeyWrap }))).toBe('owner_key_wrap_already_set');
  });

  it('keeps no passphrase hint or protected key', async () => {
    const seal = { type: 'passphrase', config: { hint: 'first pet', wrappedKeyB64: 'c2VjcmV0' } };
    const empty = { type: 'passphrase', config: { hint: '', wrappedKeyB64: '' } };
    expect(code(await patch(owner, `/capsules/${capsuleId}`, { seals: [seal] }))).toBe('forbidden_field');
    const res = await patch(owner, `/capsules/${capsuleId}`, { seals: [empty] }).expect(200);
    expect(res.body.capsule.passphraseHint).toBeNull();
    await patch(owner, `/capsules/${capsuleId}`, { seals: [] }).expect(200);
  });

  it('refuses a new-format link wherever it is put', async () => {
    const link = await buildShareLink({ origin: 'https://example.test', token: 'T'.repeat(26), capsuleKey, capsuleId, recipientId: randomUUID(), passphrase: null });
    for (const body of [{ title: link }, { teaser: { text: link } }, { title: encodeURIComponent(link) }]) {
      const res = await patch(owner, `/capsules/${capsuleId}`, body);
      expect(code(res)).toBe('forbidden_field');
      expect(JSON.stringify(res.body)).not.toContain(link.split('#')[1]);
    }
    expect(code(await patch(owner, `/capsules/${capsuleId}`, { title: 'old style https://x/c/abc#k=zzz' }))).toBe('forbidden_field');
  });

  it('removes a file that is not in the new format and keeps no file details', async () => {
    const upload = async (bytes: Uint8Array) => {
      const ticket = (await post(owner, `/capsules/${capsuleId}/media/tickets`, { name: 'file', mime: 'image/jpeg', sizeBytes: bytes.length }).expect(201)).body;
      const [row] = await db.select().from(mediaItems).where(eq(mediaItems.id, ticket.mediaId));
      await getStorageAdapter().putObject(row!.storageKey!, Buffer.from(bytes), 'image/jpeg');
      const res = await post(owner, `/media/${ticket.mediaId}/complete`, { parts: [{ partNumber: 1, eTag: 'e' }], encMeta: { name: 'holiday.jpg' } });
      return { res, mediaId: ticket.mediaId as string };
    };
    const bad = await upload(Buffer.from('plain bytes'));
    expect(code(bad.res)).toBe('content_format_rejected');
    expect(await db.select().from(mediaItems).where(eq(mediaItems.id, bad.mediaId))).toHaveLength(0);

    const { blob } = await encryptAttachment(capsuleKey, capsuleId, Buffer.from('photo'), randomUUID());
    const good = await upload(blob);
    expect(good.res.status).toBe(200);
    expect(good.res.body.media.encMeta).toBeNull();
  });

  it('seals only the letter the device named, then the content is immutable', async () => {
    const recipient = (await post(owner, `/capsules/${capsuleId}/recipients`, { email: 'friend@example.test' }).expect(201)).body;
    recipientId = recipient.recipient.id;
    token = recipient.accessToken;
    await patch(owner, `/capsules/${capsuleId}`, { unlockAt: soon() }).expect(200);

    expect(code(await post(owner, `/capsules/${capsuleId}/seal`))).toBe('stale_write');
    expect(code(await post(owner, `/capsules/${capsuleId}/seal`, { baseContentSha256: contentHash(b64(Buffer.from('x'))) }))).toBe('stale_write');
    const sealed = await post(owner, `/capsules/${capsuleId}/seal`, { baseContentSha256: written.pin.hash }).expect(200);
    expect(sealed.body.capsule.state).toBe('sealed');
    const next = await encryptLetter(capsuleKey, capsuleId, { body: 'too late' }, written.pin);
    expect(code(await patch(owner, `/capsules/${capsuleId}`, { contentDocEnc: next.contentDocEnc, baseContentSha256: written.pin.hash }))).toBe(
      'capsule_sealed',
    );
  });

  it('a copy takes the details, never the encrypted letter or key', async () => {
    const copy = (await post(owner, `/capsules/${capsuleId}/duplicate`).expect(201)).body.capsule;
    const [row] = await db.select().from(capsules).where(eq(capsules.id, copy.id));
    expect(row!.contentDocEnc).toBeNull();
    expect(row!.ownerKeyWrap).toBeNull();
  });

  it('unlocks on schedule, reaches the recipient, and takes replies in the new format once', async () => {
    expect(token).toBeTruthy();
    expect((await request(app).get(`/v1/r/${token}`).expect(200)).body.status).toBe('locked');
    await HANDLERS.capsule_unlock({ db, clock: systemClock, subjectId: capsuleId });
    const opened = (await request(app).get(`/v1/r/${token}`).expect(200)).body;
    expect(opened.status).toBe('unlocked');
    expect(opened.contentDocEnc).toBe(written.contentDocEnc);
    await db.update(capsuleRecipients).set({ status: 'opened' }).where(eq(capsuleRecipients.id, recipientId));

    const older = b64(Buffer.from('older-reply'));
    expect(code(await request(app).post(`/v1/r/${token}/replies`).send({ bodyEnc: older }))).toBe('content_format_rejected');
    const thread = { older: false as const, capsuleKey, capsuleId, recipientId };
    const reply = await encryptReply(thread, 'recipient', 'thank you');
    expect(code(await request(app).post(`/v1/r/${token}/replies`).send({ bodyEnc: reply.bodyEnc }))).toBe('content_format_rejected');
    const first = await request(app).post(`/v1/r/${token}/replies`).send(reply).expect(201);
    expect(first.body.reply.id).toBe(reply.messageId);
    expect(code(await request(app).post(`/v1/r/${token}/replies`).send(reply))).toBe('idempotency_conflict');

    const answer = await encryptReply(thread, 'owner', 'you are welcome');
    expect(code(await post(owner, `/capsules/${capsuleId}/replies`, { recipientId, bodyEnc: older }))).toBe('content_format_rejected');
    await post(owner, `/capsules/${capsuleId}/replies`, { recipientId, ...answer }).expect(201);
    expect(await db.select().from(capsuleReplies).where(eq(capsuleReplies.capsuleId, capsuleId))).toHaveLength(2);
  });

  it('keeps enforcing the new format for this account if the switch is turned off', async () => {
    setFlags(false);
    const id = (await post(owner, '/capsules', { type: 'personal' }).expect(201)).body.capsule.id;
    const res = await patch(owner, `/capsules/${id}`, { contentDocEnc: b64(Buffer.from('older')), baseContentSha256: null });
    expect(code(res)).toBe('content_format_rejected');
    setFlags(true);
  });
});
