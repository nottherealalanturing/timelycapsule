/**
 * Regression tests for the Cloudflare static-routing release blocker (2026-12-02).
 *
 * `wrangler dev` accepted the first `public/_redirects`, but a deployed preview served the wrong
 * shell for 43 of 576 requests (`/capsule/new` got the `/capsule/:id` shell, every `.txt` payload
 * of a dynamic route got HTML, and so on). Measured on real previews, the edge differs from
 * `wrangler dev` in four ways, written up at the top of `public/_redirects`:
 *   1. a static rule only counts before the first rule that has a placeholder or splat;
 *   2. rules with a placeholder or splat are tried in ASCII order of their source, not file order;
 *   3. a dynamic rule that rewrites to its own source is skipped;
 *   4. the rewritten address is not rewritten again.
 * `resolve()` below is that behaviour, so the rules can be tested without a deployment. It is a
 * model of measurements: `scripts/check-static-routing.mjs` against a real preview is the proof.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const rulesText = readFileSync(join(__dirname, '../public/_redirects'), 'utf8');

type Rule = { from: string; to: string; status: number };
const parse = (text: string): Rule[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const [from, to, status] = l.split(/\s+/);
      return { from: from!, to: to!, status: Number(status ?? 302) };
    });

const isDynamic = (r: Rule) => /[:*]/.test(r.from);

/** The files the static export puts under the prefixes the rules touch (from a real build). */
const FILES = new Set([
  '404.html', 'index.html', 'collections.html', 'pricing.html', 'settings.html', 'try.html', 'opengraph-image-y30fs4.png',
  'c/_.html', 'c/_.txt', 'c/_/__next._full.txt', 'c/_/__next._tree.txt', 'c/_/__next.!KHJldmVhbCk.c.$d$token.__PAGE__.txt',
  'o/_.html', 'o/_.txt', 'o/_/__next._full.txt', 'o/_/__next._tree.txt', 'o/_/__next.!KHJldmVhbCk.o.$d$token.__PAGE__.txt',
  'capsule/_.html', 'capsule/_.txt', 'capsule/_/__next._full.txt', 'capsule/_/__next._tree.txt',
  'capsule/_/__next.!KGFwcCk.capsule.$d$id.__PAGE__.txt', 'capsule/_/edit.html', 'capsule/_/edit.txt',
  'capsule/_/edit/__next._full.txt', 'capsule/_/edit/__next._tree.txt', 'capsule/_/edit/__next.capsule.$d$id.edit.__PAGE__.txt',
  'capsule/new.html', 'capsule/new.txt', 'capsule/new/__next._full.txt', 'capsule/new/__next._tree.txt',
  'capsule/new/__next.capsule.new.__PAGE__.txt',
  'collections/_.html', 'collections/_.txt', 'collections/_/__next._full.txt', 'collections/_/__next._tree.txt',
  'collections/_/__next.!KGFwcCk.collections.$d$id.__PAGE__.txt', 'collections/__next._full.txt',
  'collections/__next._tree.txt', 'collections/__next.!KGFwcCk.collections.__PAGE__.txt',
  'try/capsule/_.html', 'try/capsule/_.txt', 'try/capsule/_/__next._full.txt', 'try/capsule/_/__next._tree.txt',
  'try/capsule/_/__next.try.capsule.$d$id.__PAGE__.txt',
]);

type Result = { status: number; file?: string; location?: string };

function matcher(from: string) {
  const re = from
    .split(/(:[A-Za-z]\w*|\*)/)
    .map((part) => (part === '*' ? '(.*)' : part.startsWith(':') ? '([^/]+)' : part.replace(/[.\\+?^${}()|[\]]/g, '\\$&')))
    .join('');
  const names = [...from.matchAll(/:([A-Za-z]\w*)|\*/g)].map((m) => m[1] ?? 'splat');
  const regex = new RegExp(`^${re}$`);
  return (path: string) => {
    const m = regex.exec(path);
    return m ? Object.fromEntries(names.map((n, i) => [n, m[i + 1]!])) : null;
  };
}

/** What the asset router answers for a path that no rule rewrote (html_handling auto-trailing-slash). */
function asset(path: string, rewritten: boolean): Result {
  const p = path.slice(1);
  if (path === '/') return { status: 200, file: 'index.html' };
  if (path.endsWith('/')) return FILES.has(p + 'index.html') ? { status: 307, location: path.slice(0, -1) } : { status: 404, file: '404.html' };
  if (FILES.has(p) && !p.endsWith('.html')) return { status: 200, file: p };
  if (p.endsWith('.html') && FILES.has(p)) return { status: 307, location: path.slice(0, -5) };
  if (FILES.has(p + '.html')) return { status: 200, file: p + '.html' };
  void rewritten;
  return { status: 404, file: '404.html' };
}

function resolve(rules: Rule[], rawPath: string): Result {
  const path = rawPath.split('?')[0]!;
  const firstDynamic = rules.findIndex(isDynamic);
  const statics = (firstDynamic === -1 ? rules : rules.slice(0, firstDynamic)).filter((r) => !isDynamic(r));
  const dynamics = rules.filter(isDynamic).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const hit = statics.find((r) => r.from === path);
  if (hit) return hit.status >= 300 && hit.status < 400 ? { status: hit.status, location: hit.to } : asset(hit.to, true);
  for (const r of dynamics) {
    const values = matcher(r.from)(path);
    if (!values) continue;
    const to = r.to.replace(/:([A-Za-z]\w*)/g, (_, n: string) => values[n] ?? values['splat'] ?? '').replace(/:splat/g, values['splat'] ?? '');
    if (to === path) continue; // fact 3: skipped, the next rule is tried
    return r.status >= 300 && r.status < 400 ? { status: r.status, location: to } : asset(to, true);
  }
  return asset(path, false);
}

const rules = parse(rulesText);
const served = (path: string) => {
  const r = resolve(rules, path);
  return r.status === 200 ? r.file : `${r.status}${r.location ? ' ' + r.location : ''}`;
};

describe('public/_redirects is laid out for the edge, not just for wrangler dev', () => {
  it('has every static rule before the first rule with a placeholder or splat', () => {
    const firstDynamic = rules.findIndex(isDynamic);
    expect(firstDynamic).toBeGreaterThan(0);
    expect(rules.slice(firstDynamic).filter((r) => !isDynamic(r))).toEqual([]);
  });

  it('lists the rules with a placeholder or splat in strict ASCII order of their source', () => {
    const sources = rules.filter(isDynamic).map((r) => r.from);
    const sorted = [...sources].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(sources).toEqual(sorted);
    expect(new Set(sources).size).toBe(sources.length);
  });

  it('gives every static rule a real file as its own destination', () => {
    for (const r of rules.filter((x) => !isDynamic(x))) {
      expect(r.to, r.from).toBe(r.from);
      const f = r.from.slice(1);
      expect(FILES.has(f) || FILES.has(f + '.html'), `${r.from} is not a built file`).toBe(true);
    }
  });

  it('never lets a dynamic rule rewrite an address to itself (the edge skips such a rule)', () => {
    for (const r of rules.filter(isDynamic)) expect(r.to === r.from, r.from).toBe(false);
  });
});

describe('the 43 failures seen on the deployed preview (run 46957177752)', () => {
  it('serves capsule creation as its own page, not as a capsule', () => {
    expect(served('/capsule/new')).toBe('capsule/new.html');
    expect(served('/capsule/new?recipientEmail=a%40example.test')).toBe('capsule/new.html');
    expect(served('/capsule/new.txt')).toBe('capsule/new.txt');
    expect(served('/capsule/new/__next._full.txt')).toBe('capsule/new/__next._full.txt');
    expect(served('/capsule/new/__next._tree.txt')).toBe('capsule/new/__next._tree.txt');
    expect(served('/capsule/new/__next.capsule.new.__PAGE__.txt')).toBe('capsule/new/__next.capsule.new.__PAGE__.txt');
  });

  it('still gives every other capsule value the capsule shell, and "new" only its own page', () => {
    for (const id of ['abc', '0b6c1f7e-2222-4333-8444-955566667777', 'new-but-not-new', 'newer', 'Zk3-aQ_9xLmTESTONE']) {
      expect(served(`/capsule/${id}`), id).toBe('capsule/_.html');
      expect(served(`/capsule/${id}.txt`), id).toBe('capsule/_.txt');
      expect(served(`/capsule/${id}/edit`), id).toBe('capsule/_/edit.html');
      expect(served(`/capsule/${id}/edit.txt`), id).toBe('capsule/_/edit.txt');
      expect(served(`/capsule/${id}/__next._full.txt`), id).toBe('capsule/_/__next._full.txt');
      expect(served(`/capsule/${id}/edit/__next._tree.txt`), id).toBe('capsule/_/edit/__next._tree.txt');
    }
    expect(served('/capsule/new/edit')).toBe('capsule/_/edit.html');
  });

  it('serves the .txt payload of every dynamic route, for the placeholder and for any value', () => {
    for (const [dir, shell] of [['c', 'c/_'], ['capsule', 'capsule/_'], ['collections', 'collections/_'], ['try/capsule', 'try/capsule/_']] as const) {
      for (const v of ['_', 'Zk3-aQ_9xLmTESTONE', '0b6c1f7e-2222-4333-8444-955566667777', 'new-but-not-new']) {
        expect(served(`/${dir}/${v}.txt`), `${dir}/${v}.txt`).toBe(`${shell}.txt`);
        expect(served(`/${dir}/${v}`), `${dir}/${v}`).toBe(`${shell}.html`);
      }
      expect(served(`/${dir}/_.html`)).toBe(`${shell}.html`);
    }
  });

  it('serves the segment payloads of the collection list page as files, and of a collection as the shell', () => {
    for (const f of ['__next._full.txt', '__next._tree.txt', '__next.!KGFwcCk.collections.__PAGE__.txt']) {
      expect(served(`/collections/${f}`), f).toBe(`collections/${f}`);
    }
    expect(served('/collections')).toBe('collections.html');
    expect(served('/collections/abc/__next._full.txt')).toBe('collections/_/__next._full.txt');
    expect(served('/collections/_/__next._tree.txt')).toBe('collections/_/__next._tree.txt');
  });

  it('serves the recipient page, its payloads and the earlier preview image', () => {
    expect(served('/c/Zk3-aQ_9xLmTESTONE')).toBe('c/_.html');
    expect(served('/c/Zk3-aQ_9xLmTESTONE/__next._full.txt')).toBe('c/_/__next._full.txt');
    for (const t of ['-', 'Zk3-aQ_9xLmTESTONE', '0b6c1f7e-2222-4333-8444-955566667777']) {
      expect(served(`/c/${t}/opengraph-image-tvlhpa.png`), t).toBe('opengraph-image-y30fs4.png');
    }
  });

  it('keeps trailing slashes as 308 to the same address, and unknown paths as 404', () => {
    expect(served('/capsule/new/')).toBe('308 /capsule/new');
    expect(served('/c/abc/')).toBe('308 /c/abc');
    expect(served('/capsule/abc/edit/')).toBe('308 /capsule/abc/edit');
    expect(served('/try/capsule/abc/')).toBe('308 /try/capsule/abc');
    for (const p of ['/no-such-page', '/c', '/capsule', '/try/capsule', '/capsule/a/b', '/c/a/b']) expect(served(p), p).toBe('404');
  });

  it('serves ordinary pages untouched', () => {
    expect(served('/pricing')).toBe('pricing.html');
    expect(served('/settings')).toBe('settings.html');
    expect(served('/')).toBe('index.html');
  });
});

describe('the model reproduces the failure of the previous rule file (the test would have caught it)', () => {
  // public/_redirects as merged in PR #83, with the same measured edge behaviour applied.
  const previous = parse(`
/:a/ /:a 308
/:a/:b/ /:a/:b 308
/:a/:b/:c/ /:a/:b/:c 308
/:a/:b/:c/:d/ /:a/:b/:c/:d 308
/capsule/new /capsule/new 200
/capsule/new.txt /capsule/new.txt 200
/capsule/new/* /capsule/new/:splat 200
/collections/__next.* /collections/__next.:splat 200
/c/:token/opengraph-image-tvlhpa.png /opengraph-image-y30fs4.png 200
/c/:token.txt /c/_.txt 200
/c/:token/* /c/_/:splat 200
/c/:token /c/_ 200
/capsule/:id/edit.txt /capsule/_/edit.txt 200
/capsule/:id/edit/* /capsule/_/edit/:splat 200
/capsule/:id/edit /capsule/_/edit 200
/capsule/:id.txt /capsule/_.txt 200
/capsule/:id/* /capsule/_/:splat 200
/capsule/:id /capsule/_ 200
/collections/:id.txt /collections/_.txt 200
/collections/:id/* /collections/_/:splat 200
/collections/:id /collections/_ 200
/try/capsule/:id.txt /try/capsule/_.txt 200
/try/capsule/:id/* /try/capsule/_/:splat 200
/try/capsule/:id /try/capsule/_ 200
`);
  const old = (p: string) => {
    const r = resolve(previous, p);
    return r.status === 200 ? r.file : String(r.status);
  };
  it('served /capsule/new and every .txt payload wrongly', () => {
    expect(old('/capsule/new')).toBe('capsule/_.html'); // wanted capsule/new.html
    expect(old('/capsule/new.txt')).toBe('capsule/_.html'); // wanted capsule/new.txt
    expect(old('/c/_.txt')).toBe('c/_.html'); // wanted c/_.txt
    expect(old('/c/abc.txt')).toBe('c/_.html');
    expect(old('/collections/__next._full.txt')).toBe('collections/_.html');
    expect(old('/capsule/new/__next._full.txt')).toBe('capsule/_/__next._full.txt'); // wanted the file under new/
  });
});
