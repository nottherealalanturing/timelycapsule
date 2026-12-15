/** An in-memory stand-in for the key endpoints and the browser's key storage, holding only what a server would. */
import type { DeviceRecord } from '@tc/crypto/v2';
import type { KeysApi } from '../../src/lib/v2/account-keys';
import type { DeviceStore } from '../../src/lib/v2/device-store';
import type { KeysetBundleWire } from '@tc/contracts';

export function memoryStore(): DeviceStore & { records: Map<string, DeviceRecord> } {
  const records = new Map<string, DeviceRecord>();
  return {
    records,
    load: async (userId) => records.get(userId) ?? null,
    save: async (userId, record) => void records.set(userId, record),
    remove: async (userId) => void records.delete(userId),
  };
}

export function memoryKeys(userId: string): KeysApi {
  let bundle: KeysetBundleWire | null = null;
  return {
    get: async () => bundle,
    nonce: async () => ({ userId, nonce: 'A'.repeat(43) }),
    register: async (upload) =>
      (bundle = { userId, envelope: upload.envelope, wrappedAuthKey: upload.wrappedAuthKey, chain: [{ state: upload.state, tag: upload.tag }] }),
    emailCode: async () => {},
    stage: async () => {},
    pending: async () => null,
    cancel: async () => {},
    commit: async () => {},
  };
}
