/**
 * Optional platform implementations of standard primitives, registered once by an app at start-up. Without them the
 * portable ones are used. The algorithms and byte layouts are the same either way: AES-256-GCM with a 96-bit IV and a
 * 128-bit tag appended to the ciphertext, and SHA-256.
 *
 * React Native needs this because its AES otherwise runs as plain JavaScript. The website does not use it.
 */
export interface NativeAdapters {
  aesGcm?: {
    encrypt(key: Uint8Array, iv: Uint8Array, plaintext: Uint8Array, aad: Uint8Array | null): Promise<Uint8Array>;
    decrypt(key: Uint8Array, iv: Uint8Array, ciphertext: Uint8Array, aad: Uint8Array | null): Promise<Uint8Array>;
  };
  sha256?: (data: Uint8Array) => Uint8Array;
}

export const nativeAdapters: NativeAdapters = {};

export function setNativeAdapters(adapters: NativeAdapters): void {
  Object.assign(nativeAdapters, adapters);
}
