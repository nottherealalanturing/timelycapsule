/**
 * This phone's copy of an account's key: the library's passphrase-protected device record, held in SecureStore
 * (encrypted with a key in the Android Keystore or iOS Keychain). One record per account.
 *
 * It stays on this phone: Android's SecureStore config plugin keeps it out of backups, and on iOS `secure-storage.ts`
 * writes it `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, so it is not copied to a new phone through a backup or device transfer.
 * (iOS's default accessibility WOULD let it migrate.) A new phone signs in and unlocks with the passphrase or the
 * recovery key, which makes a fresh record; nothing about recovery depends on this entry travelling.
 */
import type { DeviceRecord } from '@tc/crypto/v2';
import { fromBase64Url, toBase64Url } from '@tc/crypto';
import { deleteSecret, getSecret, setSecret } from '../secure-storage';

export interface DeviceStore {
  load(userId: string): Promise<DeviceRecord | null>;
  save(userId: string, record: DeviceRecord): Promise<void>;
  remove(userId: string): Promise<void>;
}

const recordKey = (userId: string) => `tc2_device_${userId}`;
/** Outlives sign-out and `remove`, so a server cannot later talk this phone into older encryption for the account. */
const seenKey = (userId: string) => `tc2_seen_${userId}`;

export const deviceStore: DeviceStore = {
  async load(userId) {
    const raw = await getSecret(recordKey(userId));
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as { keysetId: string; recordId: string; inner: string };
      return { keysetId: value.keysetId, recordId: value.recordId, inner: fromBase64Url(value.inner) };
    } catch {
      return null;
    }
  },
  async save(userId, record) {
    await setSecret(recordKey(userId), JSON.stringify({ keysetId: record.keysetId, recordId: record.recordId, inner: toBase64Url(record.inner) }));
    await setSecret(seenKey(userId), '1');
  },
  async remove(userId) {
    await deleteSecret(recordKey(userId));
  },
};

export const hasSeenNewFormat = async (userId: string): Promise<boolean> => (await getSecret(seenKey(userId))) !== null;
