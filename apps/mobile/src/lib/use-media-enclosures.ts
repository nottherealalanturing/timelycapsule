import type { MediaItem } from '@tc/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { capsulesApi, mediaApi } from './api-client';
import { describeEncloseFailure } from './api-error-copy';
import { encloseMedia, randomIdempotencyKey, type EncloseStage, type EncloseTarget } from './media-upload';
import type { FileInfo } from './v2/letter';
import type { PickedMedia } from './media-source';
import { releaseRecording } from './recording-file';
import { deleteRow, rowAfterFailure } from './upload-rows';

/**
 * A file this screen is (or was) working on, distinct from `MediaItem`
 * (a server-confirmed, `status: 'ready'` row) — mirrors
 * `apps/web/src/components/composer/v2/enclosure-lifecycle.ts`'s own
 * `PendingEnclosure` shape and `use-enclosures.ts`'s split between `items`
 * (ready) and `pending` (everything else), not an invented state machine.
 *
 * `media`/`ticketIdempotencyKey` are only present for an item enclosed
 * *this* session — an orphaned row recovered from a previous session (see
 * `refresh` below) has neither, which is exactly why it offers Remove but
 * never Retry: the original bytes no longer exist anywhere to retry with.
 */
export interface PendingEnclosure {
  id: number;
  name: string;
  stage: EncloseStage;
  partsDone: number;
  partsTotal: number;
  error?: string;
  /** E1.4.10 — false for a failure retrying the exact same bytes cannot fix (`describeEncloseFailure`); undefined/true otherwise. Only meaningful alongside `stage: 'failed'`. */
  retryable?: boolean;
  mediaId?: string;
  media?: PickedMedia;
  ticketIdempotencyKey?: string;
}

export interface MediaEnclosuresController {
  /** Truly attached — `status: 'ready'` server rows, safe to seal with. */
  items: MediaItem[];
  /** In-flight this session, or recovered from a previous one that never finished. */
  pending: PendingEnclosure[];
  /** Fires immediately on pick/record-accept — matches web's own instant-enclose behavior, not a staged "attach later" step. */
  enclose: (media: PickedMedia) => void;
  /** Re-attempts a failed item using the bytes already held in memory — a no-op for an orphaned row (see the type comment above). */
  retry: (id: number) => void;
  /** Removes a pending/failed row, keeping it on screen until the server has deleted whatever it made. */
  removePending: (id: number) => void;
  /** Detaches an already-`ready` item — a real, immediate server delete (`DELETE /media/:id`), not a local-only hide. */
  removeItem: (item: MediaItem) => void;
}

/**
 * Owns the pending→attached lifecycle for one capsule's enclosures
 * (E1.4.7). `letter` is `null` until `useCapsuleCompose`'s
 * capsule key has resolved — the media UI only ever mounts once that
 * screen's `state.status === 'ready'`, so this is a type-safety guard, not
 * a reachable runtime gap in practice.
 *
 * Deliberately holds **no** persistence of its own: this is plain
 * component-lifetime React state (matching every other mobile hook in this
 * codebase — there is no react-query here, see `auth-context.tsx`'s own
 * header note), not a second draft store. Leaving Compose mid-upload simply
 * un-mounts this hook; the in-flight `encloseMedia` promise (and the real
 * network calls behind it) keep running until they settle regardless — the
 * exact same "abandoned mid-flight" characteristic web's own tab-close
 * behavior already has, not a new mobile-specific gap. `mountedRef` below
 * only silences the resulting "setState after unmount" React warning; it
 * does not cancel the underlying upload, matching web exactly (which has no
 * cancellation either). Reopening Compose recovers any such abandoned
 * ticket as an orphaned `pending` row via `refresh()`, below.
 */
export function useMediaEnclosures(
  capsuleId: string,
  letter: {
    encrypt: EncloseTarget['encrypt'];
    describe: (mediaId: string, info: FileInfo | null) => void;
    confirmUnchanged?: EncloseTarget['confirmUnchanged'];
  } | null,
): MediaEnclosuresController {
  // Read through a ref so a fresh object each render does not restart anything.
  const letterRef = useRef(letter);
  useEffect(() => {
    letterRef.current = letter;
  });
  const [items, setItems] = useState<MediaItem[]>([]);
  const [pending, setPending] = useState<PendingEnclosure[]>([]);
  const nextId = useRef(0);
  const mountedRef = useRef(true);
  // An accepted recording is deleted only after it uploads or the person removes it.
  const inFlightRef = useRef(new Set<number>());
  const removedRef = useRef(new Set<number>());
  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  const refresh = useCallback(async () => {
    const { data } = await capsulesApi.media(capsuleId);
    if (!mountedRef.current) return;
    setItems(data.filter((m) => m.status === 'ready'));
    setPending((prev) => {
      const known = new Set(prev.map((p) => p.mediaId).filter((v): v is string => v !== undefined));
      // A row this session's own `pending` list is still tracking already
      // has a live entry with a real stage — only a row *neither* ready nor
      // already known locally is one a previous session left behind.
      const orphaned: PendingEnclosure[] = data
        .filter((m) => m.status !== 'ready' && !known.has(m.id))
        .map((m) => ({
          id: nextId.current++,
          name: m.originalName ?? 'A file',
          stage: 'failed' as const,
          partsDone: 0,
          partsTotal: 1,
          error: 'Never finished arriving',
          mediaId: m.id,
        }));
      return [...prev, ...orphaned];
    });
  }, [capsuleId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const update = useCallback((id: number, patch: Partial<PendingEnclosure>) => {
    if (!mountedRef.current) return;
    setPending((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);

  // The handlers below read the current rows without doing their work inside a state updater.
  const pendingRef = useRef(pending);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  const listRows = useCallback(() => capsulesApi.media(capsuleId), [capsuleId]);

  /** The upload is on the server and ready: drop the row this screen was tracking. */
  const settle = useCallback(
    async (id: number, media: PickedMedia) => {
      if (!mountedRef.current) {
        releaseRecording(media);
        return;
      }
      await refresh();
      setPending((prev) => prev.filter((p) => p.id !== id));
      releaseRecording(media);
    },
    [refresh],
  );

  /** For an item removed while it was still uploading: its row goes once the upload has settled. */
  const dropRemoved = useCallback(
    async (media: PickedMedia, mediaId: string | undefined) => {
      releaseRecording(media);
      if (!mediaId) return;
      await deleteRow(() => mediaApi.delete(mediaId)).then(
        () => letterRef.current?.describe(mediaId, null),
        () => {},
      );
      // A row that could not be deleted shows up again here, where it can be removed.
      if (mountedRef.current) await refresh().catch(() => {});
    },
    [refresh],
  );

  const runEnclose = useCallback(
    async (id: number, media: PickedMedia, ticketIdempotencyKey: string) => {
      const writer = letterRef.current;
      if (!writer) return;
      let mediaId: string | undefined;
      inFlightRef.current.add(id);
      try {
        const target: EncloseTarget = {
          createTicket: mediaApi.createTicket,
          complete: mediaApi.complete,
          encrypt: writer.encrypt,
          describe: writer.describe,
          // With no way to ask, a file that cannot be cleaned is not sent.
          confirmUnchanged: writer.confirmUnchanged ?? (async () => false),
        };
        const enclosed = await encloseMedia(capsuleId, media, ticketIdempotencyKey, target, (progress) => {
          mediaId = progress.mediaId ?? mediaId;
          update(id, { stage: progress.stage, partsDone: progress.partsDone, partsTotal: progress.partsTotal, mediaId });
        });
        if (enclosed === null) {
          // Cancelled by the sender before anything was sent.
          setPending((prev) => prev.filter((p) => p.id !== id));
          releaseRecording(media);
          return;
        }
        if (removedRef.current.has(id)) await dropRemoved(media, mediaId);
        else await settle(id, media);
      } catch (err) {
        if (removedRef.current.has(id)) {
          await dropRemoved(media, mediaId);
          return;
        }
        // Only the reply may have been lost: an upload the server has finished is not a failure.
        const row = mediaId ? await rowAfterFailure(listRows, mediaId).catch(() => undefined) : undefined;
        if (row?.status === 'ready') {
          await settle(id, media).catch(() => {});
          return;
        }
        // The thrown error is always a plain status/shape message, but it is still not shown verbatim:
        // `describeEncloseFailure` (E1.4.10) maps the reachable server codes to specific copy.
        const problem = describeEncloseFailure(err);
        update(id, { stage: 'failed', error: problem.message, retryable: problem.retryable });
      } finally {
        inFlightRef.current.delete(id);
      }
    },
    [capsuleId, dropRemoved, listRows, settle, update],
  );

  const enclose = useCallback(
    (media: PickedMedia) => {
      const id = nextId.current++;
      const ticketIdempotencyKey = randomIdempotencyKey();
      setPending((prev) => [
        ...prev,
        { id, name: media.name, stage: 'encrypting', partsDone: 0, partsTotal: 1, media, ticketIdempotencyKey },
      ]);
      void runEnclose(id, media, ticketIdempotencyKey);
    },
    [runEnclose],
  );

  /**
   * While no row is known for an item, the request's outcome is unknown and the same key is sent again, so the
   * server answers with the ticket it already made, if it made one. Once a row is known, the server is asked
   * what became of it: a finished one is kept, an unfinished one is removed first, and only then is a new
   * upload started under a new key. That is never two rows for one file.
   */
  const retry = useCallback(
    (id: number) => {
      const item = pendingRef.current.find((p) => p.id === id);
      const media = item?.media;
      let key = item?.ticketIdempotencyKey;
      if (!item || !media || !key || inFlightRef.current.has(id)) return;
      inFlightRef.current.add(id);
      update(id, { stage: 'encrypting', partsDone: 0, partsTotal: 1, error: undefined, retryable: undefined });
      void (async () => {
        const { mediaId } = item;
        if (mediaId) {
          try {
            const row = await rowAfterFailure(listRows, mediaId);
            if (row?.status === 'ready') {
              await settle(id, media);
              inFlightRef.current.delete(id);
              return;
            }
            if (row) await deleteRow(() => mediaApi.delete(mediaId));
          } catch (err) {
            inFlightRef.current.delete(id);
            update(id, { stage: 'failed', error: describeEncloseFailure(err).message, retryable: true });
            if (removedRef.current.has(id)) releaseRecording(media);
            return;
          }
          letterRef.current?.describe(mediaId, null);
          key = randomIdempotencyKey();
          update(id, { mediaId: undefined, ticketIdempotencyKey: key });
        }
        if (removedRef.current.has(id)) {
          inFlightRef.current.delete(id);
          releaseRecording(media);
          return;
        }
        await runEnclose(id, media, key);
      })();
    },
    [listRows, runEnclose, settle, update],
  );

  /**
   * A row left unfinished on the server stops the capsule being sealed, so the item leaves the screen only once
   * the server has let it go. One still uploading is cleared at once, and its row when the upload settles.
   */
  const removePending = useCallback(
    (id: number) => {
      const item = pendingRef.current.find((p) => p.id === id);
      if (!item) return;
      const drop = () => {
        if (mountedRef.current) setPending((prev) => prev.filter((p) => p.id !== id));
      };
      if (inFlightRef.current.has(id)) {
        removedRef.current.add(id);
        const current = item.mediaId;
        // Stops the upload now; `dropRemoved` repeats it when the upload settles, in case this did not get through.
        if (current) void deleteRow(() => mediaApi.delete(current)).catch(() => {});
        drop();
        return;
      }
      const { media, mediaId } = item;
      if (!mediaId) {
        if (media) releaseRecording(media);
        drop();
        return;
      }
      void deleteRow(() => mediaApi.delete(mediaId)).then(
        () => {
          letterRef.current?.describe(mediaId, null);
          if (media) releaseRecording(media);
          drop();
        },
        () => update(id, { stage: 'failed', error: 'Could not remove this. Check your connection and try again.' }),
      );
    },
    [update],
  );

  const removeItem = useCallback(
    (item: MediaItem) => {
      // Best-effort, matching removePending above — a network failure here
      // must not surface as an uncaught rejection (confirmed the hard way:
      // this crashed to a redbox on a real device with the API unreachable
      // during E1.4.7's own device verification). The row simply stays
      // visible until the next successful refresh; there is no separate
      // "detach failed" UI to invent for what remains a rare edge case.
      void deleteRow(() => mediaApi.delete(item.id))
        .then(() => {
          letterRef.current?.describe(item.id, null);
          return refresh();
        })
        .catch(() => {});
    },
    [refresh],
  );

  return { items, pending, enclose, retry, removePending, removeItem };
}
