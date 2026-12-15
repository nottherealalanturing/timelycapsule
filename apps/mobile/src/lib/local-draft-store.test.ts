import { fromBase64Url, toBase64Url } from '@tc/crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `expo-sqlite` is a native module with no JS-only fallback, same reason
 * every other native Expo module in this codebase gets mocked for tests
 * (confirmed directly: importing it under plain Node throws before any of
 * this file's own code runs). This fake implements exactly the small,
 * fixed set of statements `local-draft-store.ts` actually issues — not a
 * general SQL engine — against a plain in-memory row map, so this file's
 * tests exercise the module's real upsert/lookup/delete/scoping logic and
 * its real `@tc/crypto` encryption, not a re-implementation of either.
 */
interface FakeRow {
  capsule_id: string;
  account_id: string;
  blob: string;
  updated_at: number;
}
let rows = new Map<string, FakeRow>();

vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: vi.fn(async () => ({
    execAsync: vi.fn(async () => {}),
    runAsync: vi.fn(async (sql: string, params: unknown[]) => {
      if (sql.includes('INSERT INTO drafts_v2')) {
        const [capsuleId, accountId, blob, updatedAt] = params as [string, string, string, number];
        rows.set(capsuleId, { capsule_id: capsuleId, account_id: accountId, blob, updated_at: updatedAt });
        return { changes: 1 };
      }
      if (sql.includes('DELETE FROM drafts_v2 WHERE capsule_id')) {
        return { changes: rows.delete(params[0] as string) ? 1 : 0 };
      }
      if (sql.includes('DELETE FROM drafts_v2 WHERE account_id')) {
        for (const [key, row] of rows) if (row.account_id === params[0]) rows.delete(key);
        return { changes: 0 };
      }
      throw new Error(`FakeSQLite: unrecognized runAsync statement: ${sql}`);
    }),
    getFirstAsync: vi.fn(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM drafts_v2 WHERE capsule_id')) {
        const row = rows.get(params[0] as string);
        return row ? { account_id: row.account_id, blob: row.blob } : null;
      }
      throw new Error(`FakeSQLite: unrecognized getFirstAsync statement: ${sql}`);
    }),
  })),
}));

const store = await import('./local-draft-store');
const { _resetLocalDraftDbForTests, deleteLocalDraft, deleteAllLocalDraftsForAccount } = store;
const { emptyEnvelope, textToEnvelope } = await import('./letter-envelope');
const { makeOwnerKeys } = await import('../test-support/v2');

const ACCOUNT_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const ACCOUNT_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const CAPSULE_1 = '11111111-1111-1111-1111-111111111111';
const CAPSULE_2 = '22222222-2222-2222-2222-222222222222';
const CAPSULE_3 = '33333333-3333-3333-3333-333333333333';

describe('local-draft-store.ts', () => {
  let a: Awaited<ReturnType<typeof makeOwnerKeys>>;
  let b: Awaited<ReturnType<typeof makeOwnerKeys>>;
  beforeAll(async () => {
    a = await makeOwnerKeys(ACCOUNT_A);
    b = await makeOwnerKeys(ACCOUNT_B);
  });
  beforeEach(() => {
    rows = new Map();
    _resetLocalDraftDbForTests();
  });

  const draft = (text: string) => ({ envelope: textToEnvelope(text), files: {} });
  const save = (keys: typeof a, capsuleId: string, text: string) => store.saveLocalDraft(keys, capsuleId, draft(text));
  const load = (keys: typeof a, capsuleId: string) => store.loadLocalDraft(keys, capsuleId);

  it.each([
    '',
    'Dear future me, this is a real letter.',
    'First paragraph.\n\nSecond paragraph.',
    'café 日本語 🎉 "quotes" <tags> &',
    'Lorem ipsum dolor sit amet. '.repeat(3000),
  ])('round-trips a draft (%#)', async (text) => {
    await save(a, CAPSULE_1, text);
    expect(await load(a, CAPSULE_1)).toEqual({ status: 'found', draft: draft(text) });
  });

  it('keeps the list of files with the letter', async () => {
    const value = { envelope: emptyEnvelope(), files: { 'media-1': { name: 'photo.jpg', mime: 'image/jpeg' } } };
    await store.saveLocalDraft(a, CAPSULE_1, value);
    expect(await load(a, CAPSULE_1)).toEqual({ status: 'found', draft: value });
  });

  it('stores only ciphertext, different on every save', async () => {
    const secret = 'a very specific and searchable plaintext sentence';
    await save(a, CAPSULE_1, secret);
    const first = rows.get(CAPSULE_1)!.blob;
    await save(a, CAPSULE_1, secret);
    expect(rows.size).toBe(1);
    expect(rows.get(CAPSULE_1)!.blob).not.toBe(first);
    expect(JSON.stringify(rows.get(CAPSULE_1))).not.toContain(secret);
  });

  it('deletes a tampered row instead of showing part of it', async () => {
    await save(a, CAPSULE_1, 'hello');
    const row = rows.get(CAPSULE_1)!;
    row.blob = toBase64Url(new Uint8Array(fromBase64Url(row.blob).map((v, i, all) => (i === all.length - 1 ? v ^ 1 : v))));
    expect(await load(a, CAPSULE_1)).toEqual({ status: 'corrupted' });
    expect(rows.has(CAPSULE_1)).toBe(false);
  });

  it('will not open a row moved to another capsule', async () => {
    await save(a, CAPSULE_1, 'for capsule one');
    rows.set(CAPSULE_2, { ...rows.get(CAPSULE_1)!, capsule_id: CAPSULE_2 });
    expect(await load(a, CAPSULE_2)).toEqual({ status: 'corrupted' });
  });

  it('keeps accounts apart, even when the row’s owner column is rewritten', async () => {
    await save(a, CAPSULE_1, 'account A content');
    expect(await load(b, CAPSULE_1)).toEqual({ status: 'none' });
    rows.get(CAPSULE_1)!.account_id = ACCOUNT_B;
    expect(await load(b, CAPSULE_1)).toEqual({ status: 'corrupted' });
  });

  it('deletes one draft, or every draft of one account', async () => {
    await save(a, CAPSULE_1, 'A one');
    await save(a, CAPSULE_2, 'A two');
    await save(b, CAPSULE_3, 'B one');
    await deleteLocalDraft(CAPSULE_2);
    expect(await load(a, CAPSULE_2)).toEqual({ status: 'none' });
    await deleteAllLocalDraftsForAccount(ACCOUNT_A);
    expect(await load(a, CAPSULE_1)).toEqual({ status: 'none' });
    expect((await load(b, CAPSULE_3)).status).toBe('found');
  });

  it('opens the database once for concurrent operations', async () => {
    const SQLite = await import('expo-sqlite');
    const before = vi.mocked(SQLite.openDatabaseAsync).mock.calls.length;
    await Promise.all([save(a, CAPSULE_1, 'one'), save(a, CAPSULE_2, 'two')]);
    expect(vi.mocked(SQLite.openDatabaseAsync).mock.calls.length - before).toBe(1);
  });

  it('never logs, including while discarding a bad row', async () => {
    const spies = (['log', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    await save(a, CAPSULE_1, 'sensitive letter content');
    rows.get(CAPSULE_1)!.blob = 'AAAA';
    await load(a, CAPSULE_1);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});
