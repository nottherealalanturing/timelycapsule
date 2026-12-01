#!/usr/bin/env node
// Checks the static export as Cloudflare's asset router serves it. Run against
// `wrangler dev` (or a preview): node scripts/check-static-routing.mjs http://localhost:8788
// Fails if a rewrite rule swallows a real file, a dynamic URL gets the wrong
// shell, or any response is missing (or doubles) a security header.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const base = (process.argv[2] ?? 'http://localhost:8788').replace(/\/$/, '');
const OUT = 'out';
const hash = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const read = (file) => readFileSync(join(OUT, file));

const headerRules = readFileSync(join(OUT, '_headers'), 'utf8');
const expected = Object.fromEntries(
  headerRules.split('\n\n').find((b) => b.startsWith('/*\n')).split('\n').slice(1)
    .map((l) => l.trim().split(/: (.*)/s)).map(([k, v]) => [k.toLowerCase(), v.trim()]),
);
const NO_STORE = [/^\/c\//, /^\/capsule\//, /^\/collections\//, /^\/try\/capsule\//];

const failures = [];
let requests = 0;

async function get(path, { follow = false } = {}) {
  requests += 1;
  const res = await fetch(base + path, { redirect: follow ? 'follow' : 'manual', signal: AbortSignal.timeout(10_000) });
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, body };
}

function checkHeaders(path, res) {
  for (const [name, value] of Object.entries(expected)) {
    // fetch() joins repeated headers with ", ", so equality also catches duplicates.
    if (res.headers.get(name) !== value) failures.push(`${path}: header ${name} is ${res.headers.get(name) === null ? 'missing' : 'different'}`);
  }
  const cache = res.headers.get('cache-control') ?? '';
  const pathname = path.split(/[?#]/)[0];
  if (res.status !== 200) return;
  if (NO_STORE.some((r) => r.test(pathname))) {
    if (cache !== 'no-store') failures.push(`${path}: cache-control should be no-store, is "${cache}"`);
  } else if (pathname.startsWith('/_next/static/')) {
    if (cache !== 'public, max-age=31536000, immutable') failures.push(`${path}: cache-control "${cache}"`);
  } else if (/immutable|s-maxage/.test(cache)) {
    failures.push(`${path}: unexpected long caching "${cache}"`);
  }
}

async function expectFile(path, file, options) {
  const res = await get(path, options);
  if (res.status !== 200) failures.push(`${path}: expected ${file}, got HTTP ${res.status}`);
  else if (hash(res.body) !== hash(read(file))) failures.push(`${path}: served something other than ${file}`);
  checkHeaders(path, res);
  return res;
}

// 1. Every built file is served as itself.
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(relative(OUT, p));
  }
};
walk(OUT);
let served = 0;
for (const file of files) {
  if (file === '_headers' || file === '_redirects' || file === '404.html' || file === 'settings.html') continue;
  let path = '/' + file;
  if (file === 'index.html') path = '/';
  else if (file.endsWith('.html')) path = '/' + file.slice(0, -5);
  // Asset routing may 307 a literal "$" to its percent-encoded form.
  await expectFile(path, file, { follow: path.includes('$') });
  served += 1;
}

// 2. Dynamic URLs get their route's shell, identical for every value.
const segmentFiles = (dir) => files.filter((f) => f.startsWith(dir + '/__next.')).map((f) => f.slice(dir.length + 1));
const dynamic = [
  { url: (v) => `/c/${v}`, shell: 'c/_' },
  { url: (v) => `/capsule/${v}`, shell: 'capsule/_' },
  { url: (v) => `/capsule/${v}/edit`, shell: 'capsule/_/edit' },
  { url: (v) => `/collections/${v}`, shell: 'collections/_' },
  { url: (v) => `/try/capsule/${v}`, shell: 'try/capsule/_' },
];
const values = ['Zk3-aQ_9xLmTESTONE', '0b6c1f7e-2222-4333-8444-955566667777', 'new-but-not-new'];
let dynamicCases = 0;
for (const { url, shell } of dynamic) {
  for (const value of values) {
    const path = url(value);
    const page = await expectFile(path, `${shell}.html`);
    if (page.body.includes(value)) failures.push(`${path}: the value appears in the static HTML`);
    await expectFile(`${path}?from=test`, `${shell}.html`);
    await expectFile(`${path}.txt`, `${shell}.txt`);
    for (const segment of segmentFiles(shell)) {
      await expectFile(`${path}/${segment}`, `${shell}/${segment}`, { follow: true });
    }
    dynamicCases += 1;
  }
}

// 3. Paths that must not be captured, and paths that must not exist.
await expectFile('/capsule/new', 'capsule/new.html');
await expectFile('/capsule/new?recipientEmail=a%40example.test', 'capsule/new.html');
await expectFile('/capsule/new.txt', 'capsule/new.txt');
await expectFile('/collections', 'collections.html');
for (const path of ['/no-such-page', '/c', '/c/a/b', '/capsule', '/capsule/a/b', '/try/capsule', '/specimen', '/specimen.txt', '/_headers', '/_redirects', '/.env']) {
  const res = await get(path);
  if (res.status !== 404) failures.push(`${path}: expected 404, got ${res.status}`);
  else if (hash(res.body) !== hash(read('404.html'))) failures.push(`${path}: not the 404 page`);
  checkHeaders(path, res);
}
const settings = await get('/settings');
if (settings.status !== 307 || settings.headers.get('location') !== '/settings/account') failures.push(`/settings: ${settings.status} ${settings.headers.get('location')}`);

console.log(`${requests} requests: ${served} built files, ${dynamicCases} dynamic URL cases`);
for (const f of failures.slice(0, 30)) console.log('FAIL', f);
console.log(failures.length ? `RESULT: FAIL (${failures.length})` : 'RESULT: PASS');
process.exit(failures.length ? 1 : 0);
