/**
 * The redirect and rewrite rules, run by Cloudflare's asset router (local
 * `wrangler dev`) with the real `public/_redirects` and the real generated
 * headers. The pages are stand-ins: each file's content is its own name, so a
 * response shows which file was served. `scripts/check-static-routing.mjs` does
 * the same checks against a real build.
 *
 * Run with `pnpm --filter @tc/web run test:routing`, on Node 22 or newer.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect, createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { headersFile, securityHeaders } from '../security-headers';

const WEB = join(__dirname, '..');
const ENV = { NEXT_PUBLIC_API_URL: 'https://api.timelycapsule.com/v1', TC_TELEMETRY: 'off' };
const rules = readFileSync(join(WEB, 'public/_redirects'), 'utf8');
const IMAGE = rules.match(/^\/c\/:a\/opengraph-image-tvlhpa\.png (\S+) 200$/m)?.[1] ?? '/missing.png';

const FILES = [
  '404.html', 'index.html', 'pricing.html', 'help.html', 'help/recipient-guide.html', 'legal/privacy.html',
  'login.html', 'reset.html', 'settings.html', 'settings/account.html', 'capsule/new.html', 'capsule/_.html',
  'capsule/_/edit.html', 'c/_.html', 'collections.html', 'collections/_.html', 'try.html', 'try/capsule/_.html',
  '.well-known/assetlinks.json', IMAGE.slice(1),
  // Payload files and sibling files that a dynamic rule could swallow (the 43 failures on the real edge).
  'c/_.txt', 'capsule/_.txt', 'capsule/_/edit.txt', 'collections/_.txt', 'try/capsule/_.txt', 'capsule/new.txt',
  'capsule/new/__next._full.txt', 'capsule/new/__next._tree.txt', 'capsule/new/__next.capsule.new.__PAGE__.txt',
  'capsule/_/__next._full.txt', 'collections/__next._full.txt', 'collections/__next._tree.txt',
  'collections/__next.!KGFwcCk.collections.__PAGE__.txt', 'collections/_/__next._full.txt',
  'c/_/__next._full.txt', 'try/capsule/_/__next._full.txt',
];

let directory: string;
let server: ChildProcess;
let base: string;
let port: number;
let output = '';

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const chosen = (probe.address() as AddressInfo).port;
      probe.close(() => resolve(chosen));
    });
  });

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'tc-routing-'));
  const write = (name: string, content: string) => {
    mkdirSync(dirname(join(directory, 'out', name)), { recursive: true });
    writeFileSync(join(directory, 'out', name), content);
  };
  FILES.forEach((name) => write(name, name));
  write('_redirects', rules);
  write('_headers', headersFile(ENV, readFileSync(join(WEB, 'public/_headers'), 'utf8')));
  // The shipped configuration, pointed at the stand-in files.
  writeFileSync(join(directory, 'wrangler.jsonc'), readFileSync(join(WEB, 'wrangler.jsonc'), 'utf8'));

  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const wrangler = join(dirname(createRequire(__filename).resolve('wrangler/package.json')), 'bin/wrangler.js');
  server = spawn(
    process.execPath,
    [wrangler, 'dev', '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', '0', '--show-interactive-dev-session=false'],
    { cwd: directory, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' }, detached: true },
  );
  server.stdout?.on('data', (chunk) => (output += chunk));
  server.stderr?.on('data', (chunk) => (output += chunk));
  const deadline = Date.now() + 60_000;
  for (;;) {
    const up = await fetch(`${base}/pricing`).then((r) => r.ok, () => false);
    if (up) break;
    if (Date.now() > deadline || server.exitCode !== null) throw new Error(`wrangler dev did not start:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}, 90_000);

afterAll(() => {
  // The whole process group: wrangler starts the runtime as a child.
  if (server?.pid) {
    try {
      process.kill(-server.pid, 'SIGKILL');
    } catch {
      server.kill('SIGKILL');
    }
  }
  if (directory) rmSync(directory, { recursive: true, force: true });
});

const request = async (path: string, method = 'GET') => {
  const res = await fetch(base + path, { method, redirect: 'manual', body: method === 'POST' ? 'a=1' : undefined });
  return { status: res.status, location: res.headers.get('location'), headers: res.headers, body: await res.text() };
};

function expectSecurityHeaders(headers: Headers) {
  for (const { key, value } of securityHeaders(ENV)) expect(headers.get(key), key).toBe(value);
}

/** Path without the trailing slash, and the stand-in file the direct form must serve. */
const PAGES: [string, string][] = [
  ['/pricing', 'pricing.html'],
  ['/help/recipient-guide', 'help/recipient-guide.html'],
  ['/legal/privacy', 'legal/privacy.html'],
  ['/login', 'login.html'],
  ['/reset', 'reset.html'],
  ['/settings', 'settings.html'],
  ['/settings/account', 'settings/account.html'],
  ['/capsule/new', 'capsule/new.html'],
  ['/collections', 'collections.html'],
  ['/try', 'try.html'],
  ['/c/Zk3-aQ_9xLmTOKEN', 'c/_.html'],
  ['/capsule/0b6c1f7e-2222-4333-8444-955566667777', 'capsule/_.html'],
  ['/capsule/0b6c1f7e-2222-4333-8444-955566667777/edit', 'capsule/_/edit.html'],
  ['/collections/0b6c1f7e-2222-4333-8444-955566667777', 'collections/_.html'],
  ['/try/capsule/0b6c1f7e-2222-4333-8444-955566667777', 'try/capsule/_.html'],
];

describe('direct and trailing-slash addresses', () => {
  it.each(PAGES)('%s serves its page, with the security headers', async (path, file) => {
    const res = await request(path);
    expect([res.status, res.body]).toEqual([200, file]);
    expectSecurityHeaders(res.headers);
  });

  it.each(PAGES)('%s/ redirects to it with 308, keeping the value and the security headers', async (path) => {
    for (const method of ['GET', 'HEAD', 'POST']) {
      const res = await request(`${path}/`, method);
      expect([method, res.status, res.location]).toEqual([method, 308, path]);
      expectSecurityHeaders(res.headers);
    }
  });

  it.each(PAGES)('%s/ keeps the query string', async (path) => {
    const query = '?a=1&email=a%40example.test&next=%2Fhome';
    const res = await request(`${path}/${query}`);
    expect([res.status, res.location]).toEqual([308, path + query]);
  });

  it('redirects any other address with a trailing slash the same way', async () => {
    for (const path of ['/no-such-page', '/specimen', '/.well-known/assetlinks.json']) {
      const res = await request(`${path}/`);
      expect([res.status, res.location]).toEqual([308, path]);
      expectSecurityHeaders(res.headers);
    }
  });

  it('never redirects off the site', async () => {
    // Sent as raw bytes: fetch would tidy these paths before sending them.
    const send = (path: string) =>
      new Promise<string>((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () =>
          socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`),
        );
        let data = '';
        socket.on('data', (chunk) => (data += chunk));
        socket.on('close', () => resolve(data));
        socket.on('error', reject);
      });
    const hostile = [
      '//evil.example/', '///evil.example/', '//evil.example//', '/\\evil.example/', '/\\/evil.example/',
      '/%2F%2Fevil.example/', '/%2Fevil.example/', '/%5Cevil.example/', '/%5C%5Cevil.example/',
      '/./%2e%2e//evil.example/', '/https:/evil.example/', '/https:%2F%2Fevil.example/', '/@evil.example/',
      '/a//evil.example/', '//evil.example/a/', '/%09/evil.example/',
    ];
    let redirects = 0;
    for (const path of hostile) {
      const location = (await send(path)).match(/\r\nlocation: ([^\r]*)/i)?.[1];
      if (!location) continue;
      redirects += 1;
      expect(new URL(location, 'https://timelycapsule.com/x').host, `${path} -> ${location}`).toBe('timelycapsule.com');
    }
    expect(redirects).toBeGreaterThan(0);
  });
});

describe('the earlier preview image address', () => {
  it.each(['-', 'Zk3-aQ_9xLmTOKEN'])('still returns the image under /c/%s/', async (token) => {
    for (const query of ['', '?opengraph-image.3p2tcebh-2ul6.png']) {
      const res = await request(`/c/${token}/opengraph-image-tvlhpa.png${query}`);
      expect([res.status, res.body]).toEqual([200, IMAGE.slice(1)]);
      expect(res.headers.get('content-type')).toBe('image/png');
      expectSecurityHeaders(res.headers);
    }
  });
});

describe('/settings', () => {
  it('is served as a page, as before: the page itself moves on to /settings/account', async () => {
    const res = await request('/settings?tab=1');
    expect([res.status, res.location, res.body]).toEqual([200, null, 'settings.html']);
  });
});

describe('payload files and siblings of dynamic routes (the cases that failed on the real edge)', () => {
  const CASES: [string, string][] = [
    ['/capsule/new', 'capsule/new.html'],
    ['/capsule/new.txt', 'capsule/new.txt'],
    ['/capsule/new/__next._full.txt', 'capsule/new/__next._full.txt'],
    ['/capsule/new/__next._tree.txt', 'capsule/new/__next._tree.txt'],
    ['/capsule/new/__next.capsule.new.__PAGE__.txt', 'capsule/new/__next.capsule.new.__PAGE__.txt'],
    ['/collections/__next._full.txt', 'collections/__next._full.txt'],
    ['/collections/__next._tree.txt', 'collections/__next._tree.txt'],
    ['/collections/__next.!KGFwcCk.collections.__PAGE__.txt', 'collections/__next.!KGFwcCk.collections.__PAGE__.txt'],
    ['/c/_.txt', 'c/_.txt'],
    ['/c/Zk3-aQ_9xLmTOKEN.txt', 'c/_.txt'],
    ['/capsule/_.txt', 'capsule/_.txt'],
    ['/capsule/0b6c1f7e-2222-4333-8444-955566667777.txt', 'capsule/_.txt'],
    ['/capsule/new-but-not-new.txt', 'capsule/_.txt'],
    ['/capsule/0b6c1f7e-2222-4333-8444-955566667777/edit.txt', 'capsule/_/edit.txt'],
    ['/capsule/0b6c1f7e-2222-4333-8444-955566667777/__next._full.txt', 'capsule/_/__next._full.txt'],
    ['/collections/_.txt', 'collections/_.txt'],
    ['/collections/0b6c1f7e-2222-4333-8444-955566667777.txt', 'collections/_.txt'],
    ['/collections/0b6c1f7e-2222-4333-8444-955566667777/__next._full.txt', 'collections/_/__next._full.txt'],
    ['/try/capsule/_.txt', 'try/capsule/_.txt'],
    ['/try/capsule/0b6c1f7e-2222-4333-8444-955566667777.txt', 'try/capsule/_.txt'],
    ['/try/capsule/0b6c1f7e-2222-4333-8444-955566667777/__next._full.txt', 'try/capsule/_/__next._full.txt'],
    ['/c/Zk3-aQ_9xLmTOKEN/__next._full.txt', 'c/_/__next._full.txt'],
  ];
  it.each(CASES)('%s serves %s, with the security headers', async (path, file) => {
    const res = await request(path);
    expect([res.status, res.body]).toEqual([200, file]);
    expectSecurityHeaders(res.headers);
  });
});
