import { describe, expect, it } from 'vitest';
import { R2StorageAdapter } from './r2-adapter.js';

describe('presigned uploads', () => {
  // Signing happens locally, so no store is contacted.
  const adapter = new R2StorageAdapter({ accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', endpoint: 'http://127.0.0.1:1', bucket: 'b' });

  it('sign no checksum of a body that does not exist yet', async () => {
    const url = await adapter.getSignedPutUrl('key', { expiresInSeconds: 60, contentType: 'image/jpeg' });
    expect(url).not.toContain('checksum');
  });
});

describe('aborting an upload', () => {
  const adapterAnswering = (name: string) => {
    const adapter = new R2StorageAdapter({ accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', endpoint: 'http://127.0.0.1:1', bucket: 'b' });
    (adapter as unknown as { client: { send: () => Promise<never> } }).client.send = () => Promise.reject(Object.assign(new Error(name), { name }));
    return adapter;
  };

  it('counts an upload the store no longer knows as aborted', async () => {
    await expect(adapterAnswering('NoSuchUpload').abortMultipartUpload('key', 'gone')).resolves.toBeUndefined();
  });

  it('still reports any other failure', async () => {
    await expect(adapterAnswering('InternalError').abortMultipartUpload('key', 'id')).rejects.toThrow('InternalError');
  });
});
