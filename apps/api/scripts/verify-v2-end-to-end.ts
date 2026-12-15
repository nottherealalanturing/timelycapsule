/**
 * Black-box check of the new-format server against a running API, worker and scheduler, a real
 * S3-compatible object store and Postgres. It writes and deletes data: disposable targets only.
 *
 *   API_URL=http://127.0.0.1:4199 DATABASE_URL=postgres://…/e2e S3_ENDPOINT=http://127.0.0.1:8399 \
 *   S3_BUCKET=tc-e2e S3_ACCESS_KEY=… S3_SECRET_KEY=… TC_E2E_DISPOSABLE=yes \
 *   pnpm exec tsx scripts/verify-v2-end-to-end.ts
 *
 * The API, worker and scheduler need TC_V2=on and the same store and database, with
 * SCHEDULER_TICK_MS set low. Secrets this run handled are written to SECRETS_OUT, if set, so
 * that process logs can be searched for them.
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { HeadObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import pg from 'pg';
import {
  buildSealedLetter,
  buildShareLink,
  createKeyset,
  decryptReply,
  encryptAttachment,
  encryptLetter,
  encryptReply,
  newCapsuleKey,
  newGuestCapsuleKey,
  restoreGuestCapsuleKey,
  ownerWrapFor,
  openAttachment,
  openRecipientLetter,
  readRecipientLink,
  recipientCapsuleKey,
  replyThreadFromLink,
  verifyKeyset,
  type UnlockedKeys,
} from '../../../packages/crypto/src/v2/index.js';
import { R2StorageAdapter } from '../src/modules/media/r2-adapter.js';

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const API = need('API_URL');
const DATABASE_URL = need('DATABASE_URL');
const S3 = { endpoint: need('S3_ENDPOINT'), bucket: need('S3_BUCKET'), accessKeyId: need('S3_ACCESS_KEY'), secretAccessKey: need('S3_SECRET_KEY') };
if (need('TC_E2E_DISPOSABLE') !== 'yes') throw new Error('TC_E2E_DISPOSABLE=yes is required');
for (const url of [API, DATABASE_URL, S3.endpoint]) {
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Local targets only');
}

const db = new pg.Client({ connectionString: DATABASE_URL });
const store = new S3Client({ region: 'auto', endpoint: S3.endpoint, credentials: S3, forcePathStyle: true });
const adapter = new R2StorageAdapter({ accountId: 'local', ...S3 });
const secrets: string[] = [];
const password = `pw ${randomBytes(12).toString('hex')}`;
secrets.push(password);

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
let step = 0;
const ok = (what: string) => console.log(`ok ${++step} - ${what}`);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, options: { token?: string; body?: unknown; older?: boolean } = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(`${API}/v1${path}`, {
    method,
    headers: {
      ...(options.older ? {} : { 'TC-Protocol': '2' }),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function expect(status: number, ...args: Parameters<typeof call>) {
  const res = await call(...args);
  assert.equal(res.status, status, `${args[0]} ${args[1].replace(/\/r\/[^/]+/, '/r/…')} -> ${res.status} ${res.body?.error?.code ?? ''}`);
  return res.body;
}

async function waitFor<T>(what: string, check: () => Promise<T | null | false>): Promise<T> {
  for (let i = 0; i < 90; i += 1) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** Uploads to the presigned part URLs exactly as a browser would. */
async function putParts(parts: { partNumber: number; url: string }[], bytes: Uint8Array) {
  const size = 8 * 1024 * 1024;
  const done = [];
  for (const part of parts) {
    const res = await fetch(part.url, { method: 'PUT', body: Buffer.from(bytes.subarray((part.partNumber - 1) * size, part.partNumber * size)) });
    assert.equal(res.status, 200, `upload of part ${part.partNumber} -> ${res.status}`);
    done.push({ partNumber: part.partNumber, eTag: res.headers.get('etag')! });
  }
  return done;
}

const storedKeys = async () => ((await store.send(new ListObjectsV2Command({ Bucket: S3.bucket }))).Contents ?? []).map((o) => o.Key!);
const exists = (key: string) => store.send(new HeadObjectCommand({ Bucket: S3.bucket, Key: key })).then(() => true, () => false);
const storageKey = async (mediaId: string) => (await db.query('select storage_key from media_items where id = $1', [mediaId])).rows[0]?.storage_key as string;

async function makeOwner() {
  const email = `e2e-${randomUUID()}@example.test`;
  const session = await expect(201, 'POST', '/auth/signup', { body: { email, password, displayName: 'E2E' } });
  const token = session.tokens.accessToken as string;
  const challenge = await expect(201, 'POST', '/keys/nonce', { token, body: { purpose: 'register' } });
  const created = await createKeyset({ userId: challenge.userId, nonce: Buffer.from(challenge.nonce, 'base64url') });
  const u = created.upload;
  const registered = await expect(201, 'POST', '/keys', {
    token,
    body: {
      upload: { envelope: b64url(u.envelope), wrappedAuthKey: b64url(u.wrappedAuthKey), state: b64url(u.state), tag: b64url(u.tag) },
      signature: b64url(u.signature),
    },
  });
  const wire = registered.keyset;
  const bundle = {
    userId: challenge.userId,
    chain: wire.chain.map((s: { state: string; tag: string }) => ({ state: Buffer.from(s.state, 'base64url'), tag: Buffer.from(s.tag, 'base64url') })),
    envelope: Buffer.from(wire.envelope, 'base64url'),
    wrappedAuthKey: Buffer.from(wire.wrappedAuthKey, 'base64url'),
  };
  const keyset = await verifyKeyset(created.masterKey, bundle, null);
  const keys: UnlockedKeys = { kind: 'v2', userId: challenge.userId, masterKey: created.masterKey, keyset, bundle };
  secrets.push(token, session.tokens.refreshToken, created.recoveryText, b64url(created.masterKey), b64(created.masterKey));
  return { token, keys, userId: challenge.userId as string };
}

async function adapterEdges() {
  assert.equal(await adapter.readObjectStart('missing/key', 5), null);
  assert.equal(await adapter.headObject('missing/key'), null);
  await adapter.putObject('edge/empty', Buffer.alloc(0), 'application/octet-stream');
  assert.equal((await adapter.readObjectStart('edge/empty', 5))!.length, 0);
  await adapter.putObject('edge/short', Buffer.from('ab'), 'application/octet-stream');
  assert.equal((await adapter.readObjectStart('edge/short', 5))!.toString(), 'ab');
  await adapter.putObject('edge/long', Buffer.from('abcdefgh'), 'application/octet-stream');
  assert.equal((await adapter.readObjectStart('edge/long', 5))!.toString(), 'abcde');
  const started = await adapter.createMultipartUpload('edge/abandoned', 1);
  await adapter.abortMultipartUpload('edge/abandoned', started.uploadId);
  for (const key of ['edge/empty', 'edge/short', 'edge/long']) await adapter.deleteObject(key);
  assert.equal(await adapter.headObject('edge/long'), null);
  ok('storage adapter: missing, empty, short and ranged reads, abort and delete');
}

async function guestFlow() {
  await expect(426, 'POST', '/guest/sessions', { older: true });
  const guestToken = (await expect(201, 'POST', '/guest/sessions')).guestToken as string;
  const capsule = await expect(201, 'POST', '/guest/capsules', { token: guestToken, body: { title: 'From a guest' } });
  const { id: capsuleId, recipientToken, recipientId } = capsule;
  const minted = newGuestCapsuleKey(capsuleId);
  const capsuleKey = restoreGuestCapsuleKey(minted.record, capsuleId);
  secrets.push(guestToken, recipientToken, minted.record, b64url(capsuleKey), b64(capsuleKey));
  ok('guest session and capsule; an older client is refused');

  const ticket = async (size: number) =>
    expect(201, 'POST', `/guest/capsules/${capsuleId}/media/tickets`, { token: guestToken, body: { name: 'file', mime: 'image/jpeg', sizeBytes: size } });

  // Not in the new format: refused at completion and removed from storage.
  const bad = await ticket(64);
  const badParts = await putParts(bad.parts, randomBytes(64));
  const badKey = await storageKey(bad.mediaId);
  const refused = await call('POST', `/guest/media/${bad.mediaId}/complete`, { token: guestToken, body: { parts: badParts } });
  assert.equal(refused.body.error.code, 'content_format_rejected');
  assert.equal(await exists(badKey), false);
  ok('a plain file is refused at completion and deleted from storage');

  const photo = randomBytes(1024 * 1024);
  const first = await ticket(photo.length + 33);
  const { blob } = await encryptAttachment(capsuleKey, capsuleId, photo, first.mediaId);
  const parts = await putParts(first.parts, blob);
  const completed = await expect(200, 'POST', `/guest/media/${first.mediaId}/complete`, { token: guestToken, body: { parts, encMeta: { name: 'private.jpg' } } });
  assert.equal(completed.media.status, 'ready');
  assert.equal(completed.media.sizeBytes, blob.length);
  assert.equal(completed.media.encMeta, null);
  const key = await storageKey(first.mediaId);
  assert.equal(await exists(key), true);
  ok('encrypted file: upload initiated, sent to a presigned URL and completed; details dropped');

  const loadOwn = async () => new Uint8Array((await adapter.getObject(key))!);
  const written = await buildSealedLetter(capsuleKey, capsuleId, { body: 'open me later' }, [first.mediaId], loadOwn, null);
  const unlockAt = new Date(Date.now() + 3600_000).toISOString();
  await expect(200, 'PATCH', `/guest/capsules/${capsuleId}`, { token: guestToken, body: { contentDocEnc: written.contentDocEnc, baseContentSha256: null, unlockAt } });
  await expect(409, 'POST', `/guest/capsules/${capsuleId}/seal`, { token: guestToken, body: {} });
  await expect(200, 'POST', `/guest/capsules/${capsuleId}/seal`, { token: guestToken, body: { baseContentSha256: written.pin.hash } });
  await expect(409, 'PATCH', `/guest/capsules/${capsuleId}`, { token: guestToken, body: { title: 'changed' } });
  ok('sealed with the named letter only, then immutable');

  const locked = await expect(200, 'GET', `/r/${recipientToken}`);
  assert.equal(locked.status, 'locked');
  assert.equal(locked.contentDocEnc, undefined);
  assert.equal(JSON.stringify(locked).includes('X-Amz-'), false);
  ok('recipient sees it locked, with no content and no file URL');

  const claimer = await makeOwner();
  const wraps = [{ capsuleId, ownerKeyWrap: await ownerWrapFor(claimer.keys, capsuleId, capsuleKey) }];
  const claimed = await expect(200, 'POST', '/guest/claim', { token: claimer.token, body: { guestToken, wraps } });
  assert.deepEqual(claimed.claimed, [capsuleId]);
  ok('claimed into a new-format account with its own key wrap');

  // The scheduler and worker do the unlocking; only the due time is brought forward.
  await db.query(`update capsules set unlock_at = now() where id = $1`, [capsuleId]);
  await db.query(`update scheduled_actions set run_at = now() where subject_id = $1 and kind = 'capsule_unlock'`, [capsuleId]);
  await waitFor('the scheduled unlock', async () => (await call('GET', `/r/${recipientToken}`)).body.status === 'unlocked');
  await waitFor('the recipient notice action', async () =>
    (await db.query(`select 1 from scheduled_actions where subject_id = $1 and kind = 'recipient_unlock' and state = 'done'`, [recipientId])).rowCount);
  ok('unlocked by the real scheduler and worker, recipient action done');

  const link = await buildShareLink({ origin: 'http://x.test', token: recipientToken, capsuleKey, capsuleId, recipientId, passphrase: null });
  secrets.push(link.split('#')[1]!);
  const parsed = readRecipientLink(link.slice(link.indexOf('#')))!;
  const recipientKey = await recipientCapsuleKey(parsed, null);
  const opened = await expect(200, 'GET', `/r/${recipientToken}`);
  const served = opened.media.map((m: { id: string; released: boolean }) => ({ id: m.id, released: m.released }));
  const letter = await openRecipientLetter(parsed, recipientKey, opened.contentDocEnc, served);
  assert.deepEqual(letter.problems, []);
  assert.equal((letter.letter as { body: string }).body, 'open me later');
  const download = await fetch(opened.media[0].viewUrl);
  assert.equal(download.status, 200);
  const file = await openAttachment(letter, first.mediaId, new Uint8Array(await download.arrayBuffer()));
  assert.equal(Buffer.compare(Buffer.from(file), photo), 0);
  ok('recipient with no account decrypts the letter and downloads the identical file');

  const thread = replyThreadFromLink(parsed, recipientKey);
  const reply = await encryptReply(thread, 'recipient', 'thank you');
  await expect(201, 'POST', `/r/${recipientToken}/replies`, { body: reply });
  await expect(409, 'POST', `/r/${recipientToken}/replies`, { body: reply });
  const listed = await expect(200, 'GET', `/r/${recipientToken}/replies`);
  assert.equal(await decryptReply(thread, listed.data[0]), 'thank you');
  ok('recipient replies once and reads it back');

  const action = await db.query(`select 1 from scheduled_actions where subject_id = $1 and kind = 'media_release' and state = 'pending'`, [capsuleId]);
  assert.equal(action.rowCount, 1);
  await db.query(`update capsules set media_retention_until = now() - interval '1 second' where id = $1`, [capsuleId]);
  await db.query(`update scheduled_actions set run_at = now() where subject_id = $1 and kind = 'media_release'`, [capsuleId]);
  await waitFor('the media release', async () => !(await exists(key)));
  const after = await expect(200, 'GET', `/r/${recipientToken}`);
  assert.equal(after.media[0].released, true);
  assert.equal(after.media[0].viewUrl, null);
  assert.equal(after.contentDocEnc, written.contentDocEnc);
  ok('media released on schedule: object gone, record and letter kept');
}

/** Two parts, so initiation and completion are exercised as a real multipart upload. */
async function accountMultipart() {
  const owner = await makeOwner();
  const id = (await expect(201, 'POST', '/capsules', { token: owner.token, body: { type: 'personal' } })).capsule.id as string;
  const { capsuleKey, ownerKeyWrap } = await newCapsuleKey(owner.keys, id);
  secrets.push(b64url(capsuleKey), b64(capsuleKey));
  const data = randomBytes(9 * 1024 * 1024);
  const ticket = await expect(201, 'POST', `/capsules/${id}/media/tickets`, { token: owner.token, body: { name: 'file', mime: 'video/mp4', sizeBytes: data.length + 33 } });
  assert.equal(ticket.parts.length, 2);
  const { blob } = await encryptAttachment(capsuleKey, id, data, ticket.mediaId);
  const parts = await putParts(ticket.parts, blob);

  const wrong = await call('POST', `/media/${ticket.mediaId}/complete`, { token: owner.token, body: { parts: [{ partNumber: 1, eTag: '"0"' }, parts[1]] } });
  assert.equal(wrong.body?.error?.code, 'validation_failed', `a wrong part tag answered ${wrong.status}`);
  const done = await expect(200, 'POST', `/media/${ticket.mediaId}/complete`, { token: owner.token, body: { parts } });
  assert.equal(done.media.sizeBytes, blob.length);
  const stored = (await adapter.getObject(await storageKey(ticket.mediaId)))!;
  assert.equal(createHash('sha256').update(stored).digest('hex'), createHash('sha256').update(blob).digest('hex'));
  ok('account upload in two parts: completed after a failed attempt, retrieved byte for byte');

  const letter = await encryptLetter(capsuleKey, id, { body: 'x' }, null);
  await expect(200, 'PATCH', `/capsules/${id}`, { token: owner.token, body: { ownerKeyWrap, contentDocEnc: letter.contentDocEnc, baseContentSha256: null } });
  const before = await storedKeys();
  await expect(204, 'DELETE', `/media/${ticket.mediaId}`, { token: owner.token });
  assert.equal((await storedKeys()).length, before.length - 1);
  ok('removing the attachment removes the stored object');
}

await db.connect();
try {
  await adapterEdges();
  await guestFlow();
  await accountMultipart();
  console.log(`PASS ${step} checks`);
} finally {
  if (process.env.SECRETS_OUT) writeFileSync(process.env.SECRETS_OUT, secrets.join('\n'), { mode: 0o600 });
  await db.end();
}
