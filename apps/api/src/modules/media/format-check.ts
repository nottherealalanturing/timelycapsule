import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { mediaItems } from '../../db/schema/index.js';
import { contentFormatRejected, hasNewFormatHeader, NEW_FORMAT_HEADER_BYTES } from '../protocol/index.js';
import type { StorageAdapter } from './storage-adapter.js';

export async function startsInNewFormat(adapter: StorageAdapter, storageKey: string): Promise<boolean> {
  return hasNewFormatHeader(await adapter.readObjectStart(storageKey, NEW_FORMAT_HEADER_BYTES), 'media');
}

/** An upload from a new-format writer that is not in that format is removed rather than kept. */
export async function discardUnlessNewFormat(db: Database, adapter: StorageAdapter, mediaId: string, storageKey: string): Promise<void> {
  if (await startsInNewFormat(adapter, storageKey)) return;
  await adapter.deleteObject(storageKey);
  await db.delete(mediaItems).where(eq(mediaItems.id, mediaId));
  throw contentFormatRejected();
}
