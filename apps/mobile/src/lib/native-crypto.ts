import { setNativeAdapters, type NativeAdapters } from '@tc/crypto/native-adapters';
import { requireOptionalNativeModule } from 'expo';

interface TcAead {
  encrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array, aad: Uint8Array | null): Promise<Uint8Array>;
  decrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array, aad: Uint8Array | null): Promise<Uint8Array>;
  sha256(data: Uint8Array): Uint8Array;
}

/** Native bindings read the whole backing buffer, so a view into a larger one is copied first. */
const exact = (bytes: Uint8Array): Uint8Array =>
  bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();

/**
 * Uses Android's AES-GCM and SHA-256 when the module is in the build (`modules/tc-aead`). Elsewhere the portable
 * implementations in `@tc/crypto` stay in place; the bytes produced are the same.
 */
export function installNativeCrypto(): boolean {
  const native = requireOptionalNativeModule<TcAead>('TcAead');
  if (!native) return false;
  const adapters: NativeAdapters = {
    aesGcm: {
      encrypt: (key, iv, data, aad) => native.encrypt(exact(key), exact(iv), exact(data), aad && exact(aad)),
      decrypt: (key, iv, data, aad) => native.decrypt(exact(key), exact(iv), exact(data), aad && exact(aad)),
    },
    sha256: (data) => native.sha256(exact(data)),
  };
  setNativeAdapters(adapters);
  return true;
}
