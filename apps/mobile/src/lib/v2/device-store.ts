/**
 * This phone's copy of an account's key: the library's passphrase-protected device record, held in SecureStore
 * (encrypted with a key in the Android Keystore or iOS Keychain, and left out of backups). One record per account.
 */
import type { DeviceRecord } from '@tc/crypto/v2';
import { fromBase64Url, toBase64Url } from '@tc/crypto';
import * as SecureStore from 'expo-secure-store';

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
    const raw = await SecureStore.getItemAsync(recordKey(userId));
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as { keysetId: string; recordId: string; inner: string };
      return { keysetId: value.keysetId, recordId: value.recordId, inner: fromBase64Url(value.inner) };
    } catch {
      return null;
    }
  },
  async save(userId, record) {
    await SecureStore.setItemAsync(recordKey(userId), JSON.stringify({ keysetId: record.keysetId, recordId: record.recordId, inner: toBase64Url(record.inner) }));
    await SecureStore.setItemAsync(seenKey(userId), '1');
  },
  async remove(userId) {
    await SecureStore.deleteItemAsync(recordKey(userId));
  },
};

export const hasSeenNewFormat = async (userId: string): Promise<boolean> => (await SecureStore.getItemAsync(seenKey(userId))) !== null;
