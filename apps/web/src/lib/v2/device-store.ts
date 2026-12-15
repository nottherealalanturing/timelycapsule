/**
 * What this browser keeps about an account's new-format keys.
 *
 * - The device record: the master key and the keyset pin, protected by the device passphrase and then wrapped
 *   again with a key this browser holds and cannot export (object 07 of V2.md, built here).
 * - A marker that this account has new-format keys, so a server claiming otherwise is refused.
 *
 * Records live in IndexedDB. The marker and letter versions are small values in localStorage.
 */
import { buildAad, buildHeader, ObjectType, uuidToBytes, type DeviceRecord } from '@tc/crypto/v2';

export interface StoredDevice {
  keysetId: string;
  recordId: string;
  iv: Uint8Array<ArrayBuffer>;
  outer: ArrayBuffer;
  wrappingKey: CryptoKey;
}

export interface DeviceStore {
  load(userId: string): Promise<DeviceRecord | null>;
  save(userId: string, record: DeviceRecord): Promise<void>;
  remove(userId: string): Promise<void>;
}

export interface DeviceBackend {
  get(userId: string): Promise<StoredDevice | undefined>;
  put(userId: string, value: StoredDevice): Promise<void>;
  delete(userId: string): Promise<void>;
}

const context = (keysetId: string, recordId: string) => [uuidToBytes(keysetId), uuidToBytes(recordId)];

export function createDeviceStore(backend: DeviceBackend): DeviceStore {
  return {
    async load(userId) {
      const stored = await backend.get(userId);
      if (!stored) return null;
      const header = buildHeader(ObjectType.deviceOuter);
      const inner = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: stored.iv, additionalData: buildAad(header, context(stored.keysetId, stored.recordId)) as Uint8Array<ArrayBuffer> },
        stored.wrappingKey,
        stored.outer,
      );
      return { keysetId: stored.keysetId, recordId: stored.recordId, inner: new Uint8Array(inner) };
    },
    async save(userId, record) {
      const wrappingKey =
        (await backend.get(userId))?.wrappingKey ??
        (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const header = buildHeader(ObjectType.deviceOuter);
      const outer = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: buildAad(header, context(record.keysetId, record.recordId)) as Uint8Array<ArrayBuffer> },
        wrappingKey,
        record.inner as Uint8Array<ArrayBuffer>,
      );
      await backend.put(userId, { keysetId: record.keysetId, recordId: record.recordId, iv, outer, wrappingKey });
      markNewFormatAccount(userId);
    },
    remove: (userId) => backend.delete(userId),
  };
}

const DB = 'tc-keys';
const STORE = 'devices';

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error ?? new Error('This browser will not keep keys'));
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => {
        open.result.close();
        resolve(request.result);
      };
      tx.onerror = tx.onabort = () => {
        open.result.close();
        reject(tx.error ?? new Error('This browser will not keep keys'));
      };
    };
  });
}

export const deviceStore: DeviceStore = createDeviceStore({
  get: (userId) => run<StoredDevice | undefined>('readonly', (s) => s.get(userId)),
  put: async (userId, value) => void (await run('readwrite', (s) => s.put(value, userId))),
  delete: async (userId) => void (await run('readwrite', (s) => s.delete(userId))),
});

// ── That this account uses the new format ─────────────────────────────────

const markerKey = (userId: string) => `tc:v2:${userId}`;

export function markNewFormatAccount(userId: string): void {
  if (typeof localStorage !== 'undefined') localStorage.setItem(markerKey(userId), '1');
}
export function isMarkedNewFormat(userId: string): boolean {
  return typeof localStorage !== 'undefined' && localStorage.getItem(markerKey(userId)) === '1';
}
