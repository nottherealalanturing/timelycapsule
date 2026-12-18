/**
 * The one capsule a person can make on this phone without an account. The same steps, in the same order, as the
 * website's guest flow (`apps/web/src/lib/use-guest-draft.ts`): the capsule's key is made here and kept here, the
 * server receives only ciphertext, and the link is built on the phone.
 */
import { GUEST_STORAGE_ALLOWANCE_BYTES, type MediaItem } from '@tc/contracts';
import {
  buildSealedLetter,
  buildShareLink,
  encryptAttachment,
  newGuestCapsuleKey,
  RAW_KEY_OVERHEAD,
  restoreGuestCapsuleKey,
} from '@tc/crypto/v2';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError, guestApi } from '../api-client';
import { downloadBytes } from '../binary-transfer';
import { textToEnvelope } from '../letter-envelope';
import { encloseMedia, randomIdempotencyKey } from '../media-upload';
import type { PickedMedia } from '../media-source';
import { releaseRecording } from '../recording-file';
import { deleteRow, rowAfterFailure } from '../upload-rows';
import { webOrigin } from '../recipient-links';
import { clearGuestDraft, loadGuestDraft, saveGuestDraft, type GuestDraft } from './guest-draft-store';
import { loadGuest, saveGuest, type GuestCapsule, type GuestSession } from './guest-store';
import { sealableLetter, withFileInfo } from './letter';

const EMPTY: GuestDraft = { text: '', unlockAt: null, files: {} };

export type GuestPhase =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'writing'; draft: GuestDraft; media: MediaItem[] }
  /** Sealed: the link, rebuilt from what this phone holds. */
  | { status: 'sealed'; link: string };

/** A file that did not go up. It stays listed, with the take or picked file kept, until it is added or removed. */
export interface FailedAttachment {
  id: number;
  media: PickedMedia;
  message: string;
  retryable: boolean;
  /** Set once the server has made a row for it. */
  mediaId?: string;
}

/** Refusals that trying the same file again cannot change. */
const FINAL_CODES = ['file_too_large', 'unsupported_media_type', 'quota_exceeded'];

export interface GuestController {
  phase: GuestPhase;
  failed: FailedAttachment[];
  busy: 'attaching' | 'sealing' | null;
  problem: string | null;
  setText: (text: string) => void;
  setUnlockAt: (at: Date) => void;
  attach: (media: PickedMedia) => Promise<void>;
  remove: (mediaId: string) => Promise<void>;
  retryAttachment: (id: number) => Promise<void>;
  removeFailed: (id: number) => Promise<void>;
  seal: () => Promise<void>;
  retry: () => void;
}

const linkFor = (capsule: GuestCapsule): Promise<string> =>
  buildShareLink({
    origin: webOrigin(),
    token: capsule.recipientToken,
    capsuleKey: restoreGuestCapsuleKey(capsule.keyRecord, capsule.capsuleId),
    capsuleId: capsule.capsuleId,
    recipientId: capsule.recipientId,
    passphrase: null,
  });

const describe = (err: unknown, fallback: string): string => {
  if (!(err instanceof ApiClientError)) return fallback;
  if (err.code === 'network_error') return 'Could not reach the server. Check your connection and try again.';
  if (err.code === 'creation_paused') return 'New capsules are paused for the moment. What you wrote is kept on this phone.';
  if (err.code === 'v2_not_enabled') return 'New capsules cannot be sealed from the app yet. What you wrote is kept on this phone.';
  if (err.code === 'client_upgrade_required') return 'Update the app to seal this capsule.';
  return err.status >= 400 && err.status < 500 ? err.message : fallback;
};

export function useGuestCapsule(
  // With no way to ask, a file that cannot be cleaned is not sent.
  confirmUnchanged: (name: string) => Promise<boolean> = async () => false,
): GuestController {
  const [phase, setPhase] = useState<GuestPhase>({ status: 'loading' });
  const [busy, setBusy] = useState<GuestController['busy']>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState<FailedAttachment[]>([]);
  const nextFailedId = useRef(1);
  const sessionRef = useRef<GuestSession | null>(null);
  const draftRef = useRef<GuestDraft>(EMPTY);

  const show = useCallback((draft: GuestDraft, media?: MediaItem[]) => {
    draftRef.current = draft;
    setPhase((prev) => ({ status: 'writing', draft, media: media ?? (prev.status === 'writing' ? prev.media : []) }));
  }, []);

  const change = useCallback(
    (next: GuestDraft) => {
      show(next);
      void saveGuestDraft(next).catch(() => {});
    },
    [show],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let session = await loadGuest();
      let capsule = session?.capsule ?? null;
      // A seal whose reply was lost: the server knows.
      if (session && capsule && !capsule.sealed) {
        const current = await guestApi.getCapsule(session.token, capsule.capsuleId);
        if (current.state !== 'draft') {
          capsule = { ...capsule, sealed: true };
          session = { ...session, capsule };
          await saveGuest(session);
        }
      }
      sessionRef.current = session;
      if (capsule?.sealed) {
        const link = await linkFor(capsule);
        if (!cancelled) setPhase({ status: 'sealed', link });
        return;
      }
      const draft = (await loadGuestDraft()) ?? EMPTY;
      const media = session && capsule ? (await guestApi.media.list(session.token, capsule.capsuleId)).data : [];
      if (!cancelled) show(draft, media.filter((m) => m.status === 'ready').map((m) => withFileInfo(m, draft.files)));
    })().catch(() => {
      if (!cancelled) setPhase({ status: 'error' });
    });
    return () => {
      cancelled = true;
    };
  }, [attempt, show]);

  /** Made once, on whichever comes first: the first file, or sealing. */
  const ensureCapsule = useCallback(async (): Promise<{ session: GuestSession; capsule: GuestCapsule }> => {
    let session = sessionRef.current;
    if (!session) {
      session = { token: (await guestApi.createSession()).guestToken, capsule: null };
      await saveGuest(session);
      sessionRef.current = session;
    }
    if (session.capsule) return { session, capsule: session.capsule };
    const created = await guestApi.createCapsule(session.token, {});
    const capsule: GuestCapsule = {
      capsuleId: created.id,
      recipientToken: created.recipientToken!,
      recipientId: created.recipientId!,
      keyRecord: newGuestCapsuleKey(created.id).record,
      pin: null,
      sealed: false,
    };
    session = { ...session, capsule };
    // Written at once: the capsule cannot be made a second time.
    await saveGuest(session);
    sessionRef.current = session;
    return { session, capsule };
  }, []);

  const listMedia = useCallback(async (session: GuestSession, capsule: GuestCapsule): Promise<MediaItem[]> => {
    const { data } = await guestApi.media.list(session.token, capsule.capsuleId);
    return data.filter((m) => m.status === 'ready').map((m) => withFileInfo(m, draftRef.current.files));
  }, []);

  /** Deletes a file's row on the server, and what the draft remembers about it. */
  const discard = useCallback(
    async (session: GuestSession, mediaId: string) => {
      await deleteRow(() => guestApi.media.delete(session.token, mediaId));
      const files = { ...draftRef.current.files };
      delete files[mediaId];
      change({ ...draftRef.current, files });
    },
    [change],
  );

  /** True when the server holds this file complete; the list is then brought up to date. */
  const finished = useCallback(
    async (session: GuestSession, capsule: GuestCapsule, mediaId: string): Promise<boolean> => {
      const row = await rowAfterFailure(() => guestApi.media.list(session.token, capsule.capsuleId), mediaId);
      if (row?.status !== 'ready') return false;
      show(draftRef.current, await listMedia(session, capsule));
      return true;
    },
    [listMedia, show],
  );

  /** `finished`, for use while handling a failure: not being able to ask is not an answer. */
  const finishedNow = useCallback(
    async (mediaId: string): Promise<boolean> => {
      const session = sessionRef.current;
      return session?.capsule ? finished(session, session.capsule, mediaId).catch(() => false) : false;
    },
    [finished],
  );

  const upload = useCallback(
    async (item: Pick<FailedAttachment, 'id' | 'media' | 'mediaId'>) => {
      const { id, media } = item;
      let { mediaId } = item;
      const forget = () => setFailed((list) => list.filter((f) => f.id !== id));
      const fail = (message: string, retryable = true) =>
        setFailed((list) => [...list.filter((f) => f.id !== id), { id, media, mediaId, message, retryable }]);
      setBusy('attaching');
      setProblem(null);
      let uploaded = false;
      try {
        const { session, capsule } = await ensureCapsule();
        // A guest ticket cannot be resumed. A file the server did finish is kept; a half-sent row would stop the
        // capsule being sealed, so it is removed before the file is sent again.
        if (mediaId) {
          if (await finished(session, capsule, mediaId)) {
            releaseRecording(media);
            forget();
            return;
          }
          await discard(session, mediaId);
          mediaId = undefined;
        }
        const key = restoreGuestCapsuleKey(capsule.keyRecord, capsule.capsuleId);
        const used = (await listMedia(session, capsule)).reduce((sum, m) => sum + (m.sizeBytes ?? 0), 0);
        if (media.sizeBytes != null && used + media.sizeBytes + RAW_KEY_OVERHEAD > GUEST_STORAGE_ALLOWANCE_BYTES) {
          fail('Without an account, files can total 5 MB. Remove a file or choose something smaller.');
          return;
        }
        const enclosed = await encloseMedia(
          capsule.capsuleId,
          media,
          randomIdempotencyKey(),
          {
            createTicket: (capsuleId, input) => guestApi.media.createTicket(session.token, capsuleId, input),
            complete: (mediaId, input) => guestApi.media.complete(session.token, mediaId, input),
            encrypt: async (mediaId, bytes) => (await encryptAttachment(key, capsule.capsuleId, bytes, mediaId)).blob,
            describe: (mediaId, info) => change({ ...draftRef.current, files: { ...draftRef.current.files, [mediaId]: info } }),
            confirmUnchanged,
          },
          (progress) => {
            mediaId = progress.mediaId ?? mediaId;
          },
        );
        // Only a finished upload, or the sender cancelling, releases the take. After a failure it stays on the phone.
        uploaded = true;
        releaseRecording(media);
        forget();
        if (enclosed === null) return;
        show(draftRef.current, await listMedia(session, capsule));
      } catch (err) {
        if (uploaded) setProblem(describe(err, 'The file was added, but the list could not be refreshed.'));
        // Only the reply may have been lost.
        else if (mediaId && (await finishedNow(mediaId))) {
          releaseRecording(media);
          forget();
        } else fail(describe(err, 'That file could not be added. Try again.'), !(err instanceof ApiClientError && FINAL_CODES.includes(err.code)));
      } finally {
        setBusy(null);
      }
    },
    [change, confirmUnchanged, discard, ensureCapsule, finished, finishedNow, listMedia, show],
  );

  const attach = useCallback(
    (media: PickedMedia) => upload({ id: nextFailedId.current++, media }),
    [upload],
  );

  const retryAttachment = useCallback(
    async (id: number) => {
      const item = failed.find((f) => f.id === id);
      if (item?.retryable) await upload(item);
    },
    [failed, upload],
  );

  const removeFailed = useCallback(
    async (id: number) => {
      const item = failed.find((f) => f.id === id);
      if (!item) return;
      setProblem(null);
      const session = sessionRef.current;
      try {
        // A row left unfinished on the server would stop the capsule being sealed.
        if (item.mediaId && session) await discard(session, item.mediaId);
      } catch (err) {
        setProblem(describe(err, 'That file could not be removed. Try again.'));
        return;
      }
      releaseRecording(item.media);
      setFailed((list) => list.filter((f) => f.id !== id));
    },
    [discard, failed],
  );

  const remove = useCallback(
    async (mediaId: string) => {
      const session = sessionRef.current;
      if (!session?.capsule) return;
      setProblem(null);
      try {
        await discard(session, mediaId);
        show(draftRef.current, await listMedia(session, session.capsule));
      } catch (err) {
        setProblem(describe(err, 'That file could not be removed. Try again.'));
      }
    },
    [discard, listMedia, show],
  );

  const seal = useCallback(async () => {
    setBusy('sealing');
    setProblem(null);
    try {
      const { text, unlockAt, files } = draftRef.current;
      if (!unlockAt) return;
      const made = await ensureCapsule();
      const { session } = made;
      let { capsule } = made;
      const key = restoreGuestCapsuleKey(capsule.keyRecord, capsule.capsuleId);
      const rows = (await guestApi.media.list(session.token, capsule.capsuleId)).data;
      // A file shown as not added turned out to be complete: it would be sealed, so it has to be seen first.
      const landed = failed.filter((f) => rows.some((m) => m.id === f.mediaId && m.status === 'ready'));
      if (landed.length > 0) {
        show(draftRef.current, await listMedia(session, capsule));
        landed.forEach((f) => releaseRecording(f.media));
        setFailed((list) => list.filter((f) => !landed.some((l) => l.id === f.id)));
        setProblem('A file had finished uploading after all. Check the list, then seal again.');
        return;
      }
      // Unfinished rows would stop the seal for good: this screen never lists them, so they are removed here.
      const unfinished = rows.filter((m) => m.status !== 'ready');
      for (const row of unfinished) await discard(session, row.id);
      // Ones shown as not added were already said to be left out. Any other is news to the sender.
      if (unfinished.some((row) => !failed.some((f) => f.mediaId === row.id))) {
        setProblem('A file never finished uploading, so it was removed. Add it again if you want it, then seal.');
        return;
      }
      const media = rows.filter((m) => m.status === 'ready');
      const written = await buildSealedLetter(
        key,
        capsule.capsuleId,
        sealableLetter(textToEnvelope(text), files),
        [...media].sort((a, b) => a.position - b.position).map((m) => m.id),
        async (mediaId) => downloadBytes((await guestApi.media.view(session.token, mediaId)).url),
        capsule.pin,
      );
      await guestApi.patchCapsule(session.token, capsule.capsuleId, {
        contentDocEnc: written.contentDocEnc,
        unlockAt,
        baseContentSha256: capsule.pin?.hash ?? null,
      });
      capsule = { ...capsule, pin: written.pin };
      sessionRef.current = { ...session, capsule };
      await saveGuest(sessionRef.current);
      await guestApi.sealCapsule(session.token, capsule.capsuleId, written.pin.hash);
      capsule = { ...capsule, sealed: true };
      sessionRef.current = { ...session, capsule };
      await saveGuest(sessionRef.current);
      await clearGuestDraft().catch(() => {});
      setPhase({ status: 'sealed', link: await linkFor(capsule) });
    } catch (err) {
      setProblem(describe(err, 'It was not sealed. What you wrote is still here; try again.'));
    } finally {
      setBusy(null);
    }
  }, [discard, ensureCapsule, failed, listMedia, show]);

  return {
    phase,
    busy,
    problem,
    failed,
    setText: (text) => change({ ...draftRef.current, text }),
    setUnlockAt: (at) => change({ ...draftRef.current, unlockAt: at.toISOString() }),
    attach,
    remove,
    retryAttachment,
    removeFailed,
    seal,
    retry: () => {
      setPhase({ status: 'loading' });
      setAttempt((n) => n + 1);
    },
  };
}
