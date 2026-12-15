import { decryptLocalDraft, encryptLocalDraft, type UnlockedKeys } from '@tc/crypto/v2';
import { fromBase64Url, toBase64Url } from '@tc/crypto';
import * as SQLite from 'expo-sqlite';
import { readEnvelope, type LetterEnvelope } from './letter-envelope';
import { readFiles, type LetterFiles } from './v2/letter';

/**
 * The bridge between what the user has typed and what the server has accepted.
 * A row exists exactly while the two differ: written on every edit (not
 * debounced, so it survives the app being killed before the save fires) and
 * deleted once a server save confirms.
 *
 * Encrypted with the account's local-draft key (V2.md), bound to the account's
 * keys and the capsule, so only the same account, unlocked, can read it. Only
 * the letter and its file list are kept here, never attachments.
 */

const DB_NAME = 'tc_local_drafts.db';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

/** Shared with the guest draft, which lives in its own table. */
export async function openDraftDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = SQLite.openDatabaseAsync(DB_NAME).then(async (db) => {
      // `local_drafts` was the older format's table, under a device key; its rows cannot belong to a current account.
      await db.execAsync(`
        DROP TABLE IF EXISTS local_drafts;
        CREATE TABLE IF NOT EXISTS drafts_v2 (
          capsule_id TEXT PRIMARY KEY NOT NULL,
          account_id TEXT NOT NULL,
          blob TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS guest_draft (id TEXT PRIMARY KEY NOT NULL, iv TEXT NOT NULL, ciphertext TEXT NOT NULL);
      `);
      return db;
    });
  }
  return dbPromise;
}

/** Test-only: forces the next call to reopen. */
export function _resetLocalDraftDbForTests(): void {
  dbPromise = null;
}

export interface LocalDraft {
  envelope: LetterEnvelope;
  files: LetterFiles;
}

export async function saveLocalDraft(keys: UnlockedKeys, capsuleId: string, draft: LocalDraft): Promise<void> {
  const blob = await encryptLocalDraft(keys, capsuleId, new TextEncoder().encode(JSON.stringify(draft)));
  const db = await openDraftDb();
  await db.runAsync(
    `INSERT INTO drafts_v2 (capsule_id, account_id, blob, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(capsule_id) DO UPDATE SET account_id = excluded.account_id, blob = excluded.blob, updated_at = excluded.updated_at`,
    [capsuleId, keys.userId, toBase64Url(blob), Date.now()],
  );
}

export type LocalDraftLookup = { status: 'none' } | { status: 'found'; draft: LocalDraft } | { status: 'corrupted' };

/** A row of another account is treated as no row. One that cannot be read is deleted, never shown in part. */
export async function loadLocalDraft(keys: UnlockedKeys, capsuleId: string): Promise<LocalDraftLookup> {
  const db = await openDraftDb();
  const row = await db.getFirstAsync<{ account_id: string; blob: string }>(`SELECT account_id, blob FROM drafts_v2 WHERE capsule_id = ?`, [capsuleId]);
  if (!row || row.account_id !== keys.userId) return { status: 'none' };
  try {
    const bytes = await decryptLocalDraft(keys, capsuleId, fromBase64Url(row.blob));
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { envelope?: unknown; files?: unknown };
    if (!parsed.envelope) throw new Error('unrecognized local draft shape');
    return { status: 'found', draft: { envelope: readEnvelope(parsed.envelope), files: readFiles(parsed) } };
  } catch {
    await deleteLocalDraft(capsuleId);
    return { status: 'corrupted' };
  }
}

export async function deleteLocalDraft(capsuleId: string): Promise<void> {
  const db = await openDraftDb();
  await db.runAsync(`DELETE FROM drafts_v2 WHERE capsule_id = ?`, [capsuleId]);
}

/** Sign-out: every draft row of that account goes. */
export async function deleteAllLocalDraftsForAccount(accountId: string): Promise<void> {
  const db = await openDraftDb();
  await db.runAsync(`DELETE FROM drafts_v2 WHERE account_id = ?`, [accountId]);
}
