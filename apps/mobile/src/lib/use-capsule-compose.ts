import type { Capsule, Recipient } from '@tc/contracts';
import {
  buildSealedLetter,
  encryptAttachment,
  encryptLetter,
  newCapsuleKey,
  openCapsuleKey,
  openOwnerLetter,
  StaleDraftError,
  type DraftPin,
} from '@tc/crypto/v2';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError, capsulesApi, mediaApi } from './api-client';
import { describeCapsulePatchFailure } from './api-error-copy';
import { downloadBytes } from './binary-transfer';
import { useKeys } from './keys-context';
import { emptyEnvelope, readEnvelope, textToEnvelope, type LetterEnvelope } from './letter-envelope';
import { deleteLocalDraft, loadLocalDraft, saveLocalDraft } from './local-draft-store';
import { readFiles, sealableLetter, storedDigest, type FileInfo, type LetterFiles } from './v2/letter';
import { forgetPin, loadPin, savePin } from './v2/pins';

export type ComposeState =
  | { status: 'loading' }
  | { status: 'error' }
  /** An older account can read what it has and can write nothing. */
  | { status: 'read-only' }
  /** The server offers an older letter than this phone has seen. Nothing is saved until the person resolves it. */
  | { status: 'stale' }
  | { status: 'ready'; capsule: Capsule; recipients: Recipient[]; envelope: LetterEnvelope; files: LetterFiles };

export type AutosaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error' | 'rejected';

const AUTOSAVE_IDLE_MS = 3000;

/**
 * Owns one draft's capsule key and letter, the same way `apps/web/src/lib/use-capsule-draft.ts` does: the key is made
 * once per capsule and wrapped under the account key; every save is a new numbered version that names the one it
 * replaces; this phone remembers the newest version it has seen and refuses an older one.
 *
 * Saves are debounced about 3 s and serialized. Every edit is also written, encrypted, to the phone at once, so the
 * app being killed before a save loses nothing.
 */
export function useCapsuleCompose(id: string): {
  state: ComposeState;
  retry: () => void;
  acceptServerVersion: () => void;
  autosaveStatus: AutosaveStatus;
  saveMessage: string | null;
  setText: (text: string) => void;
  setFile: (mediaId: string, info: FileInfo | null) => void;
  flush: () => Promise<void>;
  /** Encrypts a file for this capsule. The server's id for it is bound into the result, so the ticket comes first. */
  encryptForCapsule: (mediaId: string, bytes: Uint8Array) => Promise<Uint8Array>;
  /** Writes the final letter, with the list of what is enclosed, and seals it. */
  seal: (idempotencyKey: string) => Promise<Capsule>;
} {
  const { keys } = useKeys();
  const owner = keys?.kind === 'v2' ? keys : null;
  const [state, setState] = useState<ComposeState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [autosaveStatus, setAutosaveStatus] = useState<AutosaveStatus>('idle');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const capsuleKeyRef = useRef<Uint8Array | null>(null);
  const envelopeRef = useRef<LetterEnvelope>(emptyEnvelope());
  const filesRef = useRef<LetterFiles>({});
  /** The version the server holds, as far as this phone knows: what the next write replaces. */
  const pinRef = useRef<DraftPin | null>(null);
  const dirtyRef = useRef(0);
  const savedRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savePromiseRef = useRef<Promise<void> | null>(null);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  const acceptServerVersion = useCallback(() => {
    void Promise.all([forgetPin(id), deleteLocalDraft(id)]).finally(retry);
  }, [id, retry]);

  /** Encrypts and stores one version of the letter, naming the one it replaces. */
  const writeLetter = useCallback(async (): Promise<Capsule> => {
    const written = await encryptLetter(capsuleKeyRef.current!, id, sealableLetter(envelopeRef.current, filesRef.current), pinRef.current);
    try {
      const { capsule } = await capsulesApi.patch(id, {
        contentDocEnc: written.contentDocEnc,
        baseContentSha256: pinRef.current?.hash ?? null,
      });
      pinRef.current = written.pin;
      await savePin(written.pin);
      return capsule;
    } catch (err) {
      // The server may have stored this write and lost the reply.
      if (err instanceof ApiClientError && err.code === 'stale_write') {
        const { capsule } = await capsulesApi.get(id);
        if (capsule.contentDocEnc && storedDigest(capsule.contentDocEnc) === written.pin.hash) {
          pinRef.current = written.pin;
          await savePin(written.pin);
          return capsule;
        }
      }
      throw err;
    }
  }, [id]);

  const runAutosave = useCallback((): Promise<void> => {
    if (!capsuleKeyRef.current || dirtyRef.current === savedRef.current) return savePromiseRef.current ?? Promise.resolve();
    if (savePromiseRef.current) return savePromiseRef.current;

    const run = (async () => {
      while (dirtyRef.current !== savedRef.current) {
        const sending = dirtyRef.current;
        setAutosaveStatus('saving');
        try {
          const capsule = await writeLetter();
          savedRef.current = sending;
          setState((prev) => (prev.status === 'ready' ? { ...prev, capsule } : prev));
          setSaveMessage(null);
          setAutosaveStatus('saved');
          if (dirtyRef.current === sending) void deleteLocalDraft(id).catch(() => {});
        } catch (err) {
          // A 4xx will not change on retry, so it is stated rather than retried silently.
          setSaveMessage(describeCapsulePatchFailure(err));
          setAutosaveStatus(err instanceof ApiClientError && err.status >= 400 && err.status < 500 ? 'rejected' : 'error');
          break;
        }
      }
      savePromiseRef.current = null;
    })();

    savePromiseRef.current = run;
    return run;
  }, [id, writeLetter]);

  const changed = useCallback(() => {
    dirtyRef.current += 1;
    setState((prev) => (prev.status === 'ready' ? { ...prev, envelope: envelopeRef.current, files: filesRef.current } : prev));
    // A failure of the local copy must never interrupt typing.
    if (owner) void saveLocalDraft(owner, id, { envelope: envelopeRef.current, files: filesRef.current }).catch(() => {});
    if (timerRef.current) clearTimeout(timerRef.current);
    setAutosaveStatus('pending');
    timerRef.current = setTimeout(() => void runAutosave(), AUTOSAVE_IDLE_MS);
  }, [id, owner, runAutosave]);

  useEffect(() => {
    if (!keys) return;
    if (!owner) {
      const timer = setTimeout(() => setState({ status: 'read-only' }), 0);
      return () => clearTimeout(timer);
    }
    let cancelled = false;

    (async () => {
      const [{ capsule }, { data: recipients }, { data: media }] = await Promise.all([
        capsulesApi.get(id),
        capsulesApi.recipients(id),
        capsulesApi.media(id),
      ]);
      if (cancelled) return;

      let current = capsule;
      let capsuleKey: Uint8Array;
      if (current.ownerKeyWrap) {
        capsuleKey = await openCapsuleKey(owner, id, current.ownerKeyWrap);
      } else {
        const made = await newCapsuleKey(owner, id);
        current = (await capsulesApi.patch(id, { ownerKeyWrap: made.ownerKeyWrap })).capsule;
        capsuleKey = made.capsuleKey;
      }

      let envelope = emptyEnvelope();
      let files: LetterFiles = {};
      let pin: DraftPin | null = null;
      try {
        const opened = await openOwnerLetter(
          owner,
          id,
          { state: current.state, ownerKeyWrap: current.ownerKeyWrap!, contentDocEnc: current.contentDocEnc },
          media
            .filter((m) => m.status === 'ready' || m.status === 'released')
            .map((m) => ({ id: m.id, released: m.status === 'released' })),
          await loadPin(id),
        );
        pin = opened.pin;
        if (pin) await savePin(pin);
        if (opened.letter) {
          envelope = readEnvelope(opened.letter);
          files = readFiles(opened.letter);
        }
      } catch (err) {
        if (!(err instanceof StaleDraftError)) throw err;
        if (!cancelled) setState({ status: 'stale' });
        return;
      }

      // A local row is an edit the server never confirmed, so it is newer than what the server just returned.
      let unsent = false;
      try {
        const local = await loadLocalDraft(owner, id);
        if (local.status === 'found') {
          envelope = local.draft.envelope;
          files = { ...files, ...local.draft.files };
          unsent = true;
        }
      } catch {
        // The local copy is a safety net, not a requirement.
      }

      if (cancelled) return;
      capsuleKeyRef.current = capsuleKey;
      envelopeRef.current = envelope;
      filesRef.current = files;
      pinRef.current = pin;
      dirtyRef.current = 0;
      savedRef.current = 0;
      setState({ status: 'ready', capsule: current, recipients, envelope, files });
      if (unsent) changed();
    })().catch(() => {
      if (!cancelled) setState({ status: 'error' });
    });

    return () => {
      cancelled = true;
    };
  }, [id, keys, owner, attempt, changed]);

  const setText = useCallback(
    (text: string) => {
      envelopeRef.current = textToEnvelope(text, envelopeRef.current.writtenAt);
      changed();
    },
    [changed],
  );

  const setFile = useCallback(
    (mediaId: string, info: FileInfo | null) => {
      const next = { ...filesRef.current };
      if (info) next[mediaId] = info;
      else delete next[mediaId];
      filesRef.current = next;
      changed();
    },
    [changed],
  );

  const flush = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    await savePromiseRef.current;
    await runAutosave();
  }, [runAutosave]);

  const encryptForCapsule = useCallback(
    async (mediaId: string, bytes: Uint8Array) => {
      if (!capsuleKeyRef.current) throw new Error('Capsule key not ready yet');
      return (await encryptAttachment(capsuleKeyRef.current, id, bytes, mediaId)).blob;
    },
    [id],
  );

  const seal = useCallback(
    async (idempotencyKey: string) => {
      await flush();
      if (!capsuleKeyRef.current || dirtyRef.current !== savedRef.current) {
        throw new ApiClientError('upload_incomplete', 'Your last changes are not saved yet. Try again in a moment.', 409);
      }
      const { data: media } = await capsulesApi.media(id);
      if (media.some((m) => m.status !== 'ready')) {
        throw new ApiClientError('upload_incomplete', 'Media is still uploading or processing', 409);
      }
      // Every stored file is fetched, opened and hashed, so the list inside the letter is of what is really there.
      const final = await buildSealedLetter(
        capsuleKeyRef.current,
        id,
        sealableLetter(envelopeRef.current, filesRef.current),
        [...media].sort((a, b) => a.position - b.position).map((m) => m.id),
        async (mediaId) => downloadBytes((await mediaApi.view(mediaId)).url),
        pinRef.current,
      );
      await capsulesApi.patch(id, { contentDocEnc: final.contentDocEnc, baseContentSha256: pinRef.current?.hash ?? null });
      pinRef.current = final.pin;
      await savePin(final.pin);
      const { capsule } = await capsulesApi.seal(id, final.pin.hash, idempotencyKey);
      void deleteLocalDraft(id).catch(() => {});
      return capsule;
    },
    [id, flush],
  );

  return { state, retry, acceptServerVersion, autosaveStatus, saveMessage, setText, setFile, flush, encryptForCapsule, seal };
}
