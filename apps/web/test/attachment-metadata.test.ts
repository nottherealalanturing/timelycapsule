/**
 * Both web upload paths (account and guest): location and device details are gone before encryption, and a file that
 * cannot be cleaned is held until the writer says. The hooks are called directly, with React's state stubbed.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PendingEnclosure } from '../src/components/composer/v2/enclosure-lifecycle';

let pending: PendingEnclosure[] = [];
vi.mock('react', () => ({
  useState: () => [pending, (next: (prev: PendingEnclosure[]) => PendingEnclosure[]) => (pending = next(pending))],
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: [] }),
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
const { createTicket, complete } = vi.hoisted(() => ({
  createTicket: vi.fn(async () => ({ mediaId: 'media-1', parts: [{ partNumber: 1, url: 'https://store.example/1' }] })),
  complete: vi.fn(async () => ({})),
}));
vi.mock('../src/lib/api-client', () => ({
  ApiClientError: class extends Error {},
  mediaApi: { createTicket, complete, delete: async () => {} },
  guestApi: {
    media: {
      createTicket: (_t: string, _c: string, ...rest: []) => createTicket(...rest),
      complete: (_t: string, ...rest: []) => complete(...rest),
      list: async () => ({ data: [] }),
      delete: async () => {},
    },
  },
}));
vi.mock('../src/lib/v2/letter', () => ({ NEUTRAL_NAME: 'attachment', neutralMime: (m: string) => m, withFileInfo: (m: unknown) => m }));

const { useEnclosures } = await import('../src/components/composer/v2/use-enclosures');
const { useGuestEnclosures } = await import('../src/components/composer/v2/use-guest-enclosures');

const encrypted: Uint8Array[] = [];
const draft = {
  files: {},
  mediaCapsuleId: 'capsule-1',
  setFile: () => {},
  encryptedSize: (n: number) => n,
  ensureMediaCapsule: async () => ({ capsuleId: 'capsule-1' }),
  encryptAttachment: async (_id: string, bytes: Uint8Array) => {
    encrypted.push(bytes.slice());
    return bytes;
  },
};
const photo = () => new Uint8Array(readFileSync(new URL('../../../packages/media-sanitize/test-fixtures/photo.jpg', import.meta.url)));
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe.each([
  ['an account', () => useEnclosures('capsule-1', draft as never)],
  ['a guest', () => useGuestEnclosures(draft as never, 'guest-token')],
])('files enclosed by %s', (_who, hook) => {
  beforeEach(() => {
    pending = [];
    encrypted.length = 0;
    createTicket.mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, headers: { get: () => '"e"' } })));
  });

  it('removes location and device details before encryption', async () => {
    hook().onEnclose(new File([photo()], 'a.jpg', { type: 'image/jpeg' }));
    await settle();
    expect(encrypted).toHaveLength(1);
    expect(encrypted[0]!.length).toBe(photo().length);
    expect(latin1(encrypted[0]!)).not.toMatch(/FAKEMAKE|FAKEMODEL|FAKESERIAL|FAKECITY/);
    expect(pending).toEqual([]);
  });

  it('holds a file it cannot clean, sending nothing until the writer chooses', async () => {
    const file = new File(['II*\0 where and on what'], 'scan.tiff', { type: 'image/tiff' });
    hook().onEnclose(file);
    await settle();
    expect(pending.map((p) => p.stage)).toEqual(['held']);
    expect(createTicket).not.toHaveBeenCalled();

    hook().onAttachUnchanged(pending[0]!.id);
    await settle();
    expect(latin1(encrypted[0]!)).toBe('II*\0 where and on what');
    expect(pending).toEqual([]);
  });

  it('forgets a held file on cancel', async () => {
    hook().onEnclose(new File(['II*\0'], 'scan.tiff', { type: 'image/tiff' }));
    await settle();
    hook().onRemovePending(pending[0]!.id);
    expect(pending).toEqual([]);
    expect(createTicket).not.toHaveBeenCalled();
  });
});
