/**
 * Checks the storage adapter against real Cloudflare R2, using a bucket kept only for tests.
 *
 *   set -a; . ~/.tc-r2-test.env; set +a; pnpm exec tsx scripts/verify-r2.ts
 *
 * Needs R2_TEST_ACCOUNT_ID, R2_TEST_ACCESS_KEY_ID, R2_TEST_SECRET_ACCESS_KEY, R2_TEST_BUCKET. Refuses
 * a bucket whose name lacks "test". Writes under verify/ and deletes what it wrote. About 11 MB, well
 * inside the free allowance. Procedure and Cloudflare setup: deploy/oracle/docs/R2-VERIFICATION.md.
 *
 * R2_TEST_ENDPOINT, loopback only, runs the same checks against a local S3 stand-in to test the script
 * itself. Such a run prints "NOT R2" and proves nothing about Cloudflare.
 * R2_TEST_CORS_ORIGIN, optional, also checks the bucket's CORS rules answer a browser upload from there.
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { R2StorageAdapter } from '../src/modules/media/r2-adapter.js';

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const accountId = need('R2_TEST_ACCOUNT_ID');
const bucket = need('R2_TEST_BUCKET');
if (!/test/i.test(bucket) || ['tc-media', 'tc-backups'].includes(bucket)) throw new Error('Use a bucket made for tests');

const local = process.env.R2_TEST_ENDPOINT;
if (local && !['127.0.0.1', 'localhost'].includes(new URL(local).hostname)) throw new Error('R2_TEST_ENDPOINT may only be local');
const endpoint = local ?? `https://${accountId}.r2.cloudflarestorage.com`;

const adapter = new R2StorageAdapter({
  accountId,
  accessKeyId: need('R2_TEST_ACCESS_KEY_ID'),
  secretAccessKey: need('R2_TEST_SECRET_ACCESS_KEY'),
  endpoint,
  bucket,
});

const PART = 8 * 1024 * 1024;
const root = `verify/${randomUUID()}`;
const written: string[] = [];
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest();
const download = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer());
const refused = async (url: string, what: string, init?: RequestInit) => {
  const status = (await fetch(url, init)).status;
  assert.ok(status >= 400 && status < 500, `${what} -> ${status}, expected it to be refused`);
};
let step = 0;
const ok = (what: string) => console.log(`ok ${++step} - ${what}`);

async function upload(key: string, bytes: Buffer, wrongFirst = false) {
  written.push(key);
  const { uploadId, parts } = await adapter.createMultipartUpload(key, Math.max(1, Math.ceil(bytes.length / PART)));
  const done = [];
  for (const part of parts) {
    // A checksum signed before there is a body would be the checksum of nothing.
    assert.ok(!/x-amz-checksum|x-amz-sdk-checksum/i.test(part.url), 'the presigned upload URL must carry no checksum');
    const res = await fetch(part.url, { method: 'PUT', body: new Uint8Array(bytes.subarray((part.partNumber - 1) * PART, part.partNumber * PART)) });
    assert.equal(res.status, 200, `presigned upload of part ${part.partNumber} -> ${res.status}`);
    const eTag = res.headers.get('etag')!;
    const sent = bytes.subarray((part.partNumber - 1) * PART, part.partNumber * PART);
    assert.equal(eTag.replaceAll('"', '').toLowerCase(), md5(sent).toString('hex'), 'the part tag is the MD5 of what was sent');
    done.push({ partNumber: part.partNumber, eTag });
  }
  if (wrongFirst) {
    await assert.rejects(adapter.completeMultipartUpload(key, uploadId, [{ partNumber: 1, eTag: '"0"' }, ...done.slice(1)]), {
      code: 'validation_failed',
    });
    ok('a wrong part tag is a client error');
  }
  await adapter.completeMultipartUpload(key, uploadId, done);
}

try {
  const small = randomBytes(1024);
  await upload(`${root}/small`, small);
  assert.equal((await adapter.headObject(`${root}/small`))!.sizeBytes, small.length);
  assert.equal(sha((await adapter.getObject(`${root}/small`))!), sha(small));
  ok('one part: presigned upload, completion, size and contents');

  assert.equal((await adapter.readObjectStart(`${root}/small`, 5))!.toString('hex'), small.subarray(0, 5).toString('hex'));
  assert.equal(await adapter.readObjectStart(`${root}/missing`, 5), null);
  written.push(`${root}/empty`);
  await adapter.putObject(`${root}/empty`, Buffer.alloc(0), 'application/octet-stream');
  assert.equal((await adapter.readObjectStart(`${root}/empty`, 5))!.length, 0);
  ok('ranged, missing and empty reads');

  const large = randomBytes(9 * 1024 * 1024);
  await upload(`${root}/large`, large, true);
  assert.equal((await adapter.headObject(`${root}/large`))!.sizeBytes, large.length);
  const url = await adapter.getSignedGetUrl(`${root}/large`, { expiresInSeconds: 60, asAttachment: false });
  assert.equal(sha(await download(url)), sha(large));
  ok('two parts: completed and downloaded byte for byte through a signed URL');

  const unsigned = url.slice(0, url.indexOf('?'));
  await refused(unsigned, 'an unsigned read');
  await refused(url.replace(/(X-Amz-Signature=)([0-9a-f])/, (_m, p, c) => p + (c === '0' ? '1' : '0')), 'an altered signature');
  await refused(url.replace(`${root}/large`, `${root}/small`), 'a URL moved to another object');
  await refused(url.replace('X-Amz-Expires=60', 'X-Amz-Expires=3600'), 'a lengthened expiry');
  await refused(url, 'a write through a read URL', { method: 'PUT', body: new Uint8Array([1]) });
  ok('unsigned, altered, re-targeted and lengthened URLs are refused');

  const brief = await adapter.getSignedGetUrl(`${root}/small`, { expiresInSeconds: 3, asAttachment: true, filename: 'capsule.bin' });
  const first = await fetch(brief);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('content-disposition'), 'attachment; filename="capsule.bin"');
  await first.arrayBuffer();
  await new Promise((resolve) => setTimeout(resolve, 6000));
  await refused(brief, 'an expired URL');
  ok('download name is applied, and the URL stops working when it expires');

  written.push(`${root}/avatar`);
  const avatar = randomBytes(2048);
  const put = await adapter.getSignedPutUrl(`${root}/avatar`, { expiresInSeconds: 60, contentType: 'image/png' });
  assert.equal((await fetch(put, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(avatar) })).status, 200);
  assert.equal(sha((await adapter.getObject(`${root}/avatar`))!), sha(avatar));
  ok('single-request presigned upload');

  const abandoned = await adapter.createMultipartUpload(`${root}/abandoned`, 1);
  const part = await fetch(abandoned.parts[0]!.url, { method: 'PUT', body: new Uint8Array(16) });
  assert.equal(part.status, 200);
  await adapter.abortMultipartUpload(`${root}/abandoned`, abandoned.uploadId);
  await assert.rejects(
    adapter.completeMultipartUpload(`${root}/abandoned`, abandoned.uploadId, [{ partNumber: 1, eTag: part.headers.get('etag')! }]),
    { code: 'validation_failed' },
  );
  assert.equal(await adapter.headObject(`${root}/abandoned`), null);
  ok('an aborted upload leaves nothing and cannot be completed');

  const origin = process.env.R2_TEST_CORS_ORIGIN;
  if (origin) {
    const target = (await adapter.createMultipartUpload(`${root}/cors`, 1)).parts[0]!.url;
    const preflight = await fetch(target, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT' } });
    assert.ok(preflight.ok, `preflight -> ${preflight.status}`);
    const sentPart = await fetch(target, { method: 'PUT', headers: { Origin: origin }, body: new Uint8Array(16) });
    assert.match(sentPart.headers.get('access-control-expose-headers') ?? '', /etag/i);
    ok('a browser at that origin may upload and read the part tag');
  }
} finally {
  for (const key of written) await adapter.deleteObject(key);
}
for (const key of written) assert.equal(await adapter.headObject(key), null, `${key} is still there`);
ok('everything written is deleted');
console.log(`PASS ${step} checks against ${local ? `a local stand-in, NOT R2 (${local})` : 'Cloudflare R2'}`);
