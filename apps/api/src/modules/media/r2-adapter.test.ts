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
