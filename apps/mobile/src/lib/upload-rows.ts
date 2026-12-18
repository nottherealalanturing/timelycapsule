import type { MediaItem } from '@tc/contracts';
import { ApiClientError } from './api-client';

/** Removes an enclosure's server row. One that is already gone counts as removed, so a removal can be repeated. */
export async function deleteRow(remove: () => Promise<unknown>): Promise<void> {
  try {
    await remove();
  } catch (err) {
    if (!(err instanceof ApiClientError && err.status === 404)) throw err;
  }
}

/** What the server says became of an upload this phone did not hear the end of. */
export async function rowAfterFailure(list: () => Promise<{ data: MediaItem[] }>, mediaId: string): Promise<MediaItem | undefined> {
  return (await list()).data.find((m) => m.id === mediaId);
}
