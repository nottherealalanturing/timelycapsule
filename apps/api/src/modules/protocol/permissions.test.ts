/**
 * Who may do what while the new format is in force. The table is written from the migration
 * rules, independently of gate.ts: a write route missing from it fails the first test.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../../env.js';
import { createApp } from '../../app.js';
import { db, pool } from '../../db/client.js';
import { KEYLESS_WRITES, LEGACY_WRITES } from './gate.js';
import { cleanup, CURRENT, makeAccount, setFlags, type Account, type Kind } from './test-helpers.js';

const app = createApp(db);

/** public: no account needed. guest: guest token. account: any version. legacy: older keys (and new). keyless: no keys yet (and new). v2: new keys only. */
type Class = 'public' | 'guest' | 'account' | 'legacy' | 'keyless' | 'v2';

const TABLE: Record<Class, string> = {
  public: `POST /auth/signup, POST /auth/login, POST /auth/oauth/google, POST /auth/refresh, POST /auth/logout,
    POST /auth/password/forgot, POST /auth/password/reset, POST /auth/password/reset/recovery-key,
    POST /r/:token/verify/request, POST /r/:token/verify, POST /r/:token/place-check, POST /r/:token/confirm-read,
    POST /r/:token/remind, POST /r/:token/report, POST /r/:token/tz-infer, POST /r/:token/replies, POST /webhooks/resend`,
  guest: `POST /guest/sessions, POST /guest/capsules, PATCH /guest/capsules/:id, POST /guest/capsules/:id/media/tickets,
    POST /guest/media/:id/complete, PATCH /guest/media/:id, DELETE /guest/media/:id, POST /guest/capsules/:id/seal`,
  account: `DELETE /auth/sessions/:id, POST /auth/verify-email, POST /auth/verify-email/resend, POST /auth/password/change,
    PATCH /me, DELETE /me, POST /me/deletion-nonce, POST /me/export, POST /notifications/read, PUT /me/notification-prefs, DELETE /me/push-tokens/:id,
    POST /blocks, DELETE /blocks/:email, POST /received/:id/report`,
  legacy: `POST /capsules/:id/archive, POST /capsules/:id/unarchive, POST /capsules/:id/trash, POST /capsules/:id/restore,
    POST /capsules/:id/withdraw, POST /capsules/:id/purge`,
  keyless: `POST /auth/password/set-initial, POST /me/email/change, POST /me/email/confirm, POST /me/avatar, POST /me/push-tokens,
    POST /keys, POST /keys/nonce, POST /keys/email-code, POST /keys/pending, DELETE /keys/pending, POST /keys/pending/commit`,
  v2: `POST /guest/claim, POST /capsules, PATCH /capsules/:id/owner-key-wrap, PATCH /capsules/:id, POST /capsules/:id/seal,
    POST /capsules/:id/duplicate, POST /capsules/:id/extend, POST /capsules/:id/recipients, PATCH /capsules/:id/recipients/:rid,
    DELETE /capsules/:id/recipients/:rid, POST /capsules/:id/recipients/:rid/new-link,
    POST /capsules/:id/recipients/:rid/resend-invite, POST /capsules/:id/recipients/:rid/announce,
    POST /capsules/:id/media/tickets, POST /capsules/:id/media/release, POST /media/:id/complete, PATCH /media/:id,
    DELETE /media/:id, POST /capsules/:id/replies, POST /r/:token/save, POST /contacts, PATCH /contacts/:id,
    DELETE /contacts/:id, POST /contact-groups, PATCH /contact-groups/:id, DELETE /contact-groups/:id,
    POST /contact-groups/:id/members, DELETE /contact-groups/:id/members/:contactId, POST /tags, PATCH /tags/:id,
    DELETE /tags/:id, PUT /capsules/:id/tags, PUT /capsules/:id/favorite, POST /collections, PATCH /collections/:id,
    DELETE /collections/:id, POST /collections/:id/items, PUT /collections/:id/items,
    DELETE /collections/:id/items/:capsuleId, POST /places/reverse-geocode`,
};

interface Route {
  method: string;
  path: string;
  cls: Class;
}

const ROUTES: Route[] = Object.entries(TABLE).flatMap(([cls, list]) =>
  list.split(',').map((entry) => {
    const [method, path] = entry.trim().split(' ') as [string, string];
    return { method, path, cls: cls as Class };
  }),
);

const ALLOWED: Record<Kind, Class[]> = {
  none: ['account', 'keyless'],
  legacy: ['account', 'legacy'],
  v2: ['account', 'legacy', 'keyless', 'v2'],
};

const GATE_CODES = ['client_upgrade_required', 'account_upgrade_required', 'keys_required'];

const concrete = (path: string) => path.replace(/:(email)/, 'nobody%40example.test').replace(/:[A-Za-z]+/g, () => randomUUID());

function call(route: { method: string; path: string }, headers: Record<string, string>) {
  const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
  return request(app)[method](`/v1${concrete(route.path)}`).set(headers).send({});
}

function expectedRefusal(kind: Kind, current: boolean, cls: Class): string | null {
  // An older app reaches an older account's permitted actions, and nothing else.
  if (kind !== 'legacy' && !current) return 'client_upgrade_required';
  if (ALLOWED[kind].includes(cls)) return null;
  if (!current) return 'client_upgrade_required';
  return kind === 'legacy' ? 'account_upgrade_required' : 'keys_required';
}

describe('permissions while the new format is in force', () => {
  const accounts = {} as Record<Kind, Account>;

  beforeAll(async () => {
    for (const kind of ['none', 'legacy', 'v2'] as const) accounts[kind] = await makeAccount(app, kind);
  }, 60_000);

  afterAll(async () => {
    setFlags(false);
    await cleanup();
    await pool.end();
  });

  it('classifies every write route the app has', () => {
    const found: string[] = [];
    for (const layer of (app as never as { router: { stack: { handle: { stack?: { route?: { path: string; methods: object } }[] } }[] } }).router.stack) {
      for (const inner of layer.handle.stack ?? []) {
        if (!inner.route) continue;
        for (const method of Object.keys(inner.route.methods)) {
          if (method !== 'get') found.push(`${method.toUpperCase()} ${inner.route.path}`);
        }
      }
    }
    expect(found.sort()).toEqual(ROUTES.map((r) => `${r.method} ${r.path}`).sort());
  });

  it('has no permission rule that matches no route', () => {
    for (const [method, pattern] of [...LEGACY_WRITES, ...KEYLESS_WRITES]) {
      const hit = ROUTES.some((r) => r.method === method && pattern.test(r.path.replace(/:[A-Za-z]+/g, 'x')));
      expect(hit, `${method} ${pattern}`).toBe(true);
    }
  });

  it('every signed-in route refuses a request with no session', async () => {
    setFlags(true);
    for (const route of ROUTES.filter((r) => r.cls !== 'public' && r.cls !== 'guest')) {
      const res = await call(route, CURRENT);
      expect(res.status, `${route.method} ${route.path}`).toBe(401);
    }
  });

  for (const kind of ['none', 'legacy', 'v2'] as const) {
    for (const current of [true, false]) {
      it(`${kind} account, ${current ? 'current' : 'older'} client`, async () => {
        setFlags(true);
        const signedIn = ROUTES.filter((r) => r.cls !== 'public' && r.cls !== 'guest');
        // Account deletion really happens where it is allowed, so it goes last.
        signedIn.sort((a, b) => Number(a.path === '/me' && a.method === 'DELETE') - Number(b.path === '/me' && b.method === 'DELETE'));
        const wrong: string[] = [];
        for (const route of signedIn) {
          const res = await call(route, { ...accounts[kind].auth, ...(current ? CURRENT : {}) });
          const code = res.body?.error?.code as string | undefined;
          const expected = expectedRefusal(kind, current, route.cls);
          const gated = code && GATE_CODES.includes(code) ? code : null;
          if (gated !== expected) wrong.push(`${route.method} ${route.path}: expected ${expected}, got ${res.status} ${code}`);
          if (res.status >= 500 && res.status !== 503) wrong.push(`${route.method} ${route.path}: ${res.status} ${code}`);
        }
        expect(wrong).toEqual([]);
      }, 60_000);
    }

    it(`${kind} account reads`, async () => {
      setFlags(true);
      await request(app).get('/v1/me').set(accounts[kind].auth).set(CURRENT).expect(200);
      await request(app).get('/v1/capsules').set(accounts[kind].auth).set(CURRENT).expect(200);
      const older = await request(app).get('/v1/capsules').set(accounts[kind].auth);
      expect(older.status).toBe(kind === 'legacy' ? 200 : 426);
    });
  }

  it('a keyless account cannot reach a refused route by changing the path’s case', async () => {
    setFlags(true);
    const res = await request(app).post('/v1/CAPSULES').set(accounts.none.auth).set(CURRENT).send({ type: 'note' });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('is not applied at all while the switch is off', async () => {
    setFlags(false);
    for (const kind of ['none', 'legacy', 'v2'] as const) {
      const res = await request(app).post('/v1/tags').set(accounts[kind].auth).send({});
      expect(GATE_CODES).not.toContain(res.body?.error?.code);
    }
  });
});
