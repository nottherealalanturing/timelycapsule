import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { decryptBytes as webDecrypt, encryptBytes as webEncrypt } from './aes';
import { decryptBytes, encryptBytes } from './aes.native';
import { nativeAdapters, setNativeAdapters } from './native-adapters';
import { sha256 } from './v2/hash';

/** Stands in for the Android module: a second, independent AES-GCM with the tag appended, as javax.crypto does. */
const platform = {
  aesGcm: {
    async encrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array, aad: Uint8Array | null) {
      const c = createCipheriv('aes-256-gcm', key, iv);
      if (aad) c.setAAD(aad);
      return new Uint8Array(Buffer.concat([c.update(data), c.final(), c.getAuthTag()]));
    },
    async decrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array, aad: Uint8Array | null) {
      const d = createDecipheriv('aes-256-gcm', key, iv);
      if (aad) d.setAAD(aad);
      d.setAuthTag(data.subarray(data.length - 16));
      return new Uint8Array(Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]));
    },
  },
  sha256: (data: Uint8Array) => new Uint8Array(createHash('sha256').update(data).digest()),
};

const key = new Uint8Array(32).fill(7);
const aad = new TextEncoder().encode('context');
const plain = new TextEncoder().encode('the same bytes either way');

afterEach(() => {
  delete nativeAdapters.aesGcm;
  delete nativeAdapters.sha256;
});

describe('platform adapters', () => {
  it('produce and open the same bytes as the portable implementations', async () => {
    const portable = await encryptBytes(key, plain, aad);
    setNativeAdapters(platform);
    const native = await encryptBytes(key, plain, aad, portable.iv);
    expect(native.ciphertext).toEqual(portable.ciphertext);
    expect(await decryptBytes(key, portable.iv, portable.ciphertext, aad)).toEqual(plain);
    expect(await webDecrypt(key, native.iv, native.ciphertext, aad)).toEqual(plain);
    const fromWeb = await webEncrypt(key, plain, aad);
    expect(await decryptBytes(key, fromWeb.iv, fromWeb.ciphertext, aad)).toEqual(plain);
  });

  it('still refuses altered ciphertext and different additional data', async () => {
    setNativeAdapters(platform);
    const { iv, ciphertext } = await encryptBytes(key, plain, aad);
    const altered = ciphertext.slice();
    altered[0]! ^= 1;
    await expect(decryptBytes(key, iv, altered, aad)).rejects.toThrow();
    await expect(decryptBytes(key, iv, ciphertext)).rejects.toThrow();
  });

  it('hashes the same', () => {
    const portable = sha256(plain);
    setNativeAdapters(platform);
    expect(sha256(plain)).toEqual(portable);
  });
});
