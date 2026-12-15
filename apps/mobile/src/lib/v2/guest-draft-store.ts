/**
 * The guest's unsealed letter, kept on the phone so closing the app loses nothing. Encrypted with the device-local
 * draft key; there is no account to encrypt it under.
 */
import { decryptBytes, encryptBytes, fromBase64Url, toBase64Url } from '@tc/crypto';
import { openDraftDb } from '../local-draft-store';
import { getLocalDraftKey } from '../local-draft-key';
import type { LetterFiles } from './letter';

export interface GuestDraft {
  text: string;
  /** ISO time the writer chose, or null. */
  unlockAt: string | null;
  files: LetterFiles;
}

const ROW = 'guest';

export async function saveGuestDraft(draft: GuestDraft): Promise<void> {
  const { iv, ciphertext } = await encryptBytes(await getLocalDraftKey(), new TextEncoder().encode(JSON.stringify(draft)));
  const db = await openDraftDb();
  await db.runAsync(
    `INSERT INTO guest_draft (id, iv, ciphertext) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET iv = excluded.iv, ciphertext = excluded.ciphertext`,
    [ROW, toBase64Url(iv), toBase64Url(ciphertext)],
  );
}

export async function loadGuestDraft(): Promise<GuestDraft | null> {
  const db = await openDraftDb();
  const row = await db.getFirstAsync<{ iv: string; ciphertext: string }>(`SELECT iv, ciphertext FROM guest_draft WHERE id = ?`, [ROW]);
  if (!row) return null;
  try {
    const bytes = await decryptBytes(await getLocalDraftKey(), fromBase64Url(row.iv), fromBase64Url(row.ciphertext));
    return JSON.parse(new TextDecoder().decode(bytes)) as GuestDraft;
  } catch {
    return null;
  }
}

export async function clearGuestDraft(): Promise<void> {
  const db = await openDraftDb();
  await db.runAsync(`DELETE FROM guest_draft WHERE id = ?`, [ROW]);
}
