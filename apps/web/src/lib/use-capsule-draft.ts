'use client';

import type { Capsule, PatchCapsuleRequest } from '@tc/contracts';
import { fromBase64Url, toBase64Url } from '@tc/crypto';
import {
  buildSealedLetter,
  buildShareLink,
  decryptLocalDraft,
  encryptAttachment as sealAttachment,
  encryptLetter,
  encryptLocalDraft,
  newCapsuleKey,
  openCapsuleKey,
  openOwnerLetter,
  RAW_KEY_OVERHEAD,
  StaleDraftError,
  type DraftPin,
  type PassphraseChoice,
  type UnlockedKeys,
} from '@tc/crypto/v2';
import { useCallback, useEffect, useRef, useState } from 'react';
import { track } from './analytics';
import { ApiClientError, capsulesApi, mediaApi, recipientsApi } from './api-client';
import { useKeys } from './keys-context';
import { readFiles, sealableLetter, storedDigest, type FileInfo, type LetterFiles } from './v2/letter';
import { forgetPin, loadPin, savePin } from './v2/pins';

import { emptyEnvelope, readEnvelope } from './letter-envelope';

/**
 * `contentDoc` holds a `LetterEnvelope` — the TipTap document plus anything
 * else that is *content* and therefore has to be encrypted with it, currently
 * place-as-memory.
 */
const EMPTY_DOC = emptyEnvelope();

/** The unsent copy kept against a refresh. Encrypted: only this account's unlocked keys can read it. */
const draftCacheKey = (capsuleId: string) => `tc:draft2:${capsuleId}`;

interface DraftCache {
  contentDoc: unknown;
  files: LetterFiles;
  patch: PatchCapsuleRequest;
}

async function readCache(keys: UnlockedKeys, capsuleId: string): Promise<DraftCache | null> {
  const raw = localStorage.getItem(draftCacheKey(capsuleId));
  if (!raw) return null;
  try {
    const bytes = await decryptLocalDraft(keys, capsuleId, fromBase64Url(raw));
    return JSON.parse(new TextDecoder().decode(bytes)) as DraftCache;
  } catch {
    return null;
  }
}

const clearCache = (capsuleId: string) => localStorage.removeItem(draftCacheKey(capsuleId));

/**
 * recipientId -> the one-time raw access token returned by `POST
 * .../recipients` — the server hashes it at rest and never returns the raw
 * form again (T-09 decisions log), so the *only* copy that will ever exist
 * anywhere is whatever the browser is holding right after creation. This
 * used to live only in a `useRef` Map, deliberately never persisted — but
 * "never persisted" meant a reload between adding a recipient and sealing
 * silently and permanently lost the ability to notify them at all: not just
 * at seal time, but forever, since `resendInvite` also needs a raw token to
 * build its link from. Persisting it client-side is the same accepted
 * tradeoff `lib/guest-store.ts` already makes for the guest capsule key
 * (documented there as "no way around this... an accepted tradeoff") — a
 * *different* keyspace from the content-draft cache above, because that one
 * is cleared after every successful autosave (line ~220 below) and a
 * recipient token needs to survive from "added" all the way to "announced,"
 * which spans many autosave cycles.
 */
function recipientTokensCacheKey(capsuleId: string): string {
  return `tc:draft:${capsuleId}:recipient-tokens`;
}

function readRecipientTokens(capsuleId: string): Map<string, string> {
  if (typeof window === 'undefined') return new Map();
  try {
    const raw = localStorage.getItem(recipientTokensCacheKey(capsuleId));
    if (!raw) return new Map();
    return new Map(Object.entries(JSON.parse(raw) as Record<string, string>));
  } catch {
    return new Map();
  }
}

function writeRecipientTokens(capsuleId: string, tokens: Map<string, string>): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(recipientTokensCacheKey(capsuleId), JSON.stringify(Object.fromEntries(tokens)));
}

function clearRecipientTokens(capsuleId: string): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(recipientTokensCacheKey(capsuleId));
}

export interface AnnounceResult {
  total: number;
  succeeded: number;
  /** Recipient ids whose announce call failed — surfaced so a caller can say honestly that sealing worked but notifying didn't, rather than implying delivery happened. */
  failedRecipientIds: string[];
}

export type AutosaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error' | 'rejected';

export interface CapsuleDraft {
  capsule: Capsule | null;
  contentDoc: unknown;
  loading: boolean;
  /** True once the capsule key is available (unwrapped or freshly generated) — content edits are meaningless until then. */
  ready: boolean;
  autosaveStatus: AutosaveStatus;
  /**
   * Why the last save was refused, when the server refused it on its merits
   * rather than failing to arrive.
   *
   * The distinction matters because the two need opposite advice. A transport
   * failure resolves itself on the next attempt; a rejected value never will,
   * and `pendingPatchRef` keeps re-sending it — so a capsule whose moment had
   * slipped into the past stopped saving the writer's words entirely, while
   * the header cheerfully said "retrying". It self-heals the moment the
   * offending field is changed, because the new value overwrites the pending
   * one; what was missing was any way to know which field to change.
   */
  saveRejection: ApiClientError | null;
  /** Merges into local state immediately (cached to localStorage) and queues a debounced encrypted sync. */
  patch: (fields: PatchCapsuleRequest) => void;
  setContentDoc: (doc: unknown) => void;
  /** Flushes any pending autosave immediately — call before seal/navigation. */
  flush: () => Promise<void>;
  /** Set when the server offers an older version of the letter than this device has seen. Nothing is saved until resolved. */
  stale: boolean;
  /** Accept what the server holds. The person asks for this; it is never automatic. */
  acceptServerVersion: () => void;
  /** File names, types and notes, which travel inside the encrypted letter. */
  files: LetterFiles;
  setFile: (mediaId: string, info: FileInfo | null) => void;
  /** How large a file will be once encrypted, for the upload ticket. */
  encryptedSize: (plainBytes: number) => number;
  /** Encrypts a file for this capsule. The server's id for it is bound into the result, so the ticket comes first. */
  encryptAttachment: (mediaId: string, bytes: Uint8Array) => Promise<Uint8Array>;
  /**
   * Protects recipient links with a passphrase. It is held in memory only, never sent: after a reload it has to be
   * entered again before sealing.
   */
  linkPassphrase: PassphraseChoice | null;
  setLinkPassphrase: (choice: PassphraseChoice | null) => void;
  /** Writes the final letter, with the list of what is enclosed, and seals it. */
  seal: () => Promise<void>;
  /**
   * Remembers a just-created recipient's one-time raw access token — call
   * right after `recipientsApi.create` resolves, while the token is still
   * in hand. Persisted client-side (see `writeRecipientTokens` above) so a
   * reload before sealing doesn't lose the only copy that will ever exist.
   */
  registerRecipientToken: (recipientId: string, accessToken: string) => void;
  /**
   * Builds and sends the "something is waiting" email for every recipient
   * added this session (via `registerRecipientToken`), immediately after a
   * successful seal. The capsule key never leaves this hook — only the
   * fully-assembled link (built here, client-side) is sent to the server,
   * which drops it into the email unparsed (T-14 decisions log). Resolves
   * with a summary rather than swallowing per-recipient failures, so the
   * seal flow can tell a writer honestly when sealing worked but notifying
   * someone didn't.
   */
  sendAnnounceToAll: (capsuleId: string) => Promise<AnnounceResult>;
  /**
   * The recipient links, built here in the browser from the in-memory capsule key and the saved
   * one-time access tokens, so the owner can hand them over themselves. Makes no request and sends
   * nothing anywhere.
   */
  buildShareLinks: () => Promise<{ recipientId: string; link: string }[]>;
  /** Drops the saved one-time tokens once the owner has been through the share step. */
  forgetShareTokens: (capsuleId: string) => void;
}

const AUTOSAVE_IDLE_MS = 3000;

/**
 * Owns a single capsule draft's local state, local-storage crash recovery,
 * and debounced encrypted autosave. Content (contentDoc) is always E2E
 * encrypted client-side before it leaves the browser (06 §A) — the capsule
 * key itself is generated once per capsule and wrapped under the owner's
 * master key, matching the same key already used at seal time (there's no
 * separate "draft key"; drafts and sealed capsules share one capsule key).
 */
export function useCapsuleDraft(capsuleId: string | null): CapsuleDraft {
  const { keys } = useKeys();
  const owner = keys?.kind === 'v2' ? keys : null;
  const [capsule, setCapsule] = useState<Capsule | null>(null);
  const [contentDoc, setContentDocState] = useState<unknown>(EMPTY_DOC);
  const [files, setFilesState] = useState<LetterFiles>({});
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [stale, setStale] = useState(false);
  const [reload, setReload] = useState(0);
  const [autosaveStatus, setAutosaveStatus] = useState<AutosaveStatus>('idle');
  const [saveRejection, setSaveRejection] = useState<ApiClientError | null>(null);
  const [linkPassphrase, setLinkPassphrase] = useState<PassphraseChoice | null>(null);

  const capsuleKeyRef = useRef<Uint8Array | null>(null);
  /** The version the server holds, as far as this device knows: what the next write replaces. */
  const pinRef = useRef<DraftPin | null>(null);
  const filesRef = useRef<LetterFiles>({});
  const pendingPatchRef = useRef<PatchCapsuleRequest>({});
  const recipientTokensRef = useRef<Map<string, string>>(new Map());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Saves are serialized: a slow earlier request must not overwrite a newer one.
  const savePromiseRef = useRef<Promise<void> | null>(null);
  const cacheChainRef = useRef<Promise<void>>(Promise.resolve());
  // TipTap binds `onUpdate` once, so callbacks read these refs rather than state.
  const contentDocRef = useRef<unknown>(EMPTY_DOC);
  const contentAddedFiredRef = useRef(false);
  const scheduleSetFiredRef = useRef(false);

  // --- Load + capsule-key bootstrap ---
  useEffect(() => {
    if (!capsuleId || !owner) return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      setStale(false);
      const { capsule: loaded } = await capsulesApi.get(capsuleId);
      const served = (await mediaApi.list(capsuleId)).data.filter((m) => m.status === 'ready' || m.status === 'released');
      if (cancelled) return;

      if (loaded.ownerKeyWrap) {
        capsuleKeyRef.current = await openCapsuleKey(owner, capsuleId, loaded.ownerKeyWrap);
      } else {
        const made = await newCapsuleKey(owner, capsuleId);
        const { capsule: patched } = await capsulesApi.patch(capsuleId, { ownerKeyWrap: made.ownerKeyWrap });
        loaded.ownerKeyWrap = patched.ownerKeyWrap;
        capsuleKeyRef.current = made.capsuleKey;
      }
      recipientTokensRef.current = readRecipientTokens(capsuleId);

      let doc: unknown = EMPTY_DOC;
      let savedFiles: LetterFiles = {};
      try {
        const opened = await openOwnerLetter(
          owner,
          capsuleId,
          { state: loaded.state, ownerKeyWrap: loaded.ownerKeyWrap!, contentDocEnc: loaded.contentDocEnc },
          served.map((m) => ({ id: m.id, released: m.status === 'released' })),
          loadPin(capsuleId),
        );
        pinRef.current = opened.pin;
        if (opened.pin) savePin(opened.pin);
        if (opened.letter) {
          doc = readEnvelope(opened.letter);
          savedFiles = readFiles(opened.letter);
        }
      } catch (err) {
        if (!(err instanceof StaleDraftError)) throw err;
        setStale(true);
        setLoading(false);
        return;
      }

      // Unsent local edits win over the last synced version: a refresh mid-edit loses nothing.
      const cached = await readCache(owner, capsuleId);
      if (cancelled) return;
      if (cached) {
        doc = cached.contentDoc;
        savedFiles = { ...savedFiles, ...cached.files };
        pendingPatchRef.current = cached.patch;
      }
      setCapsule({ ...loaded, ...cached?.patch } as Capsule);
      contentDocRef.current = doc;
      setContentDocState(doc);
      filesRef.current = savedFiles;
      setFilesState(savedFiles);

      setLoading(false);
      setReady(true);
    })().catch(() => {
      if (!cancelled) setAutosaveStatus('error');
    });

    return () => {
      cancelled = true;
    };
  }, [capsuleId, owner, reload]);

  const acceptServerVersion = useCallback(() => {
    if (!capsuleId) return;
    forgetPin(capsuleId);
    clearCache(capsuleId);
    setReload((n) => n + 1);
  }, [capsuleId]);

  /** Encrypts and stores one version of the letter, naming the one it replaces. */
  const writeLetter = useCallback(
    async (patchToSend: PatchCapsuleRequest): Promise<Capsule> => {
      const id = capsuleId!;
      const written = await encryptLetter(capsuleKeyRef.current!, id, sealableLetter(contentDocRef.current, filesRef.current), pinRef.current);
      try {
        const { capsule: updated } = await capsulesApi.patch(id, {
          ...patchToSend,
          contentDocEnc: written.contentDocEnc,
          baseContentSha256: pinRef.current?.hash ?? null,
        });
        pinRef.current = written.pin;
        savePin(written.pin);
        return updated;
      } catch (err) {
        // The server may have stored this write and lost the reply.
        if (err instanceof ApiClientError && err.code === 'stale_write') {
          const { capsule: current } = await capsulesApi.get(id);
          if (current.contentDocEnc && (await storedDigest(current.contentDocEnc)) === written.pin.hash) {
            pinRef.current = written.pin;
            savePin(written.pin);
            return current;
          }
        }
        throw err;
      }
    },
    [capsuleId],
  );

  const runAutosave = useCallback((): Promise<void> => {
    if (!capsuleId || !capsuleKeyRef.current) return Promise.resolve();
    if (savePromiseRef.current) return savePromiseRef.current;

    const run = (async () => {
      let rerun = true;
      while (rerun) {
        rerun = false;
        const patchToSend = pendingPatchRef.current;
        setAutosaveStatus('saving');
        try {
          const updated = await writeLetter(patchToSend);
          setCapsule(updated);
          for (const key of Object.keys(patchToSend)) {
            delete (pendingPatchRef.current as Record<string, unknown>)[key];
          }
          await cacheChainRef.current;
          clearCache(capsuleId);
          setSaveRejection(null);
          setAutosaveStatus('saved');
          rerun = Object.keys(pendingPatchRef.current).length > 0;
        } catch (err) {
          // A 4xx will not change on retry, so it is stated rather than retried silently.
          const refused = err instanceof ApiClientError && err.status >= 400 && err.status < 500;
          setSaveRejection(refused ? (err as ApiClientError) : null);
          setAutosaveStatus(refused ? 'rejected' : 'error');
        }
      }
      savePromiseRef.current = null;
    })();

    savePromiseRef.current = run;
    return run;
  }, [capsuleId, writeLetter]);

  const scheduleAutosave = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setAutosaveStatus('pending');
    timerRef.current = setTimeout(() => void runAutosave(), AUTOSAVE_IDLE_MS);
  }, [runAutosave]);

  const cacheLocally = useCallback(() => {
    if (!capsuleId || !owner) return;
    const snapshot = JSON.stringify({ contentDoc: contentDocRef.current, files: filesRef.current, patch: pendingPatchRef.current });
    cacheChainRef.current = cacheChainRef.current
      .then(async () => {
        const blob = await encryptLocalDraft(owner, capsuleId, new TextEncoder().encode(snapshot));
        localStorage.setItem(draftCacheKey(capsuleId), toBase64Url(blob));
      })
      .catch(() => {
        // Storage full or refused: the autosave still runs.
      });
  }, [capsuleId, owner]);

  const patch = useCallback(
    (fields: PatchCapsuleRequest) => {
      if (!scheduleSetFiredRef.current && ('unlockAt' in fields || 'unlockLocal' in fields)) {
        scheduleSetFiredRef.current = true;
        track('schedule_set');
      }
      pendingPatchRef.current = { ...pendingPatchRef.current, ...fields };
      setCapsule((prev) => (prev ? ({ ...prev, ...fields } as Capsule) : prev));
      cacheLocally();
      scheduleAutosave();
    },
    [cacheLocally, scheduleAutosave],
  );

  const setContentDoc = useCallback(
    (doc: unknown) => {
      const written = readEnvelope(doc);
      const isBlank = JSON.stringify(written.doc) === JSON.stringify(EMPTY_DOC.doc) && written.writtenAt === null;
      if (!contentAddedFiredRef.current && !isBlank) {
        contentAddedFiredRef.current = true;
        track('content_added');
      }
      contentDocRef.current = doc;
      setContentDocState(doc);
      cacheLocally();
      scheduleAutosave();
    },
    [cacheLocally, scheduleAutosave],
  );

  const setFile = useCallback(
    (mediaId: string, info: FileInfo | null) => {
      const next = { ...filesRef.current };
      if (info) next[mediaId] = info;
      else delete next[mediaId];
      filesRef.current = next;
      setFilesState(next);
      cacheLocally();
      scheduleAutosave();
    },
    [cacheLocally, scheduleAutosave],
  );

  const flush = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    await runAutosave();
  }, [runAutosave]);

  const encryptedSize = useCallback((plainBytes: number) => plainBytes + RAW_KEY_OVERHEAD, []);

  const encryptAttachment = useCallback(
    async (mediaId: string, bytes: Uint8Array) => {
      if (!capsuleKeyRef.current || !capsuleId) throw new Error('Capsule key not ready yet');
      return (await sealAttachment(capsuleKeyRef.current, capsuleId, bytes, mediaId)).blob;
    },
    [capsuleId],
  );

  const seal = useCallback(async () => {
    const id = capsuleId!;
    await flush();
    if (pendingPatchRef.current && Object.keys(pendingPatchRef.current).length > 0) {
      throw new ApiClientError('upload_incomplete', 'Your last changes are not saved yet. Try again in a moment.', 409);
    }
    const media = (await mediaApi.list(id)).data;
    if (media.some((m) => m.status !== 'ready')) {
      throw new ApiClientError('upload_incomplete', 'Media is still uploading or processing', 409);
    }
    const ordered = [...media].sort((a, b) => a.position - b.position);
    // Every stored file is fetched, opened and hashed, so the list inside the letter is of what is really there.
    const final = await buildSealedLetter(
      capsuleKeyRef.current!,
      id,
      sealableLetter(contentDocRef.current, filesRef.current),
      ordered.map((m) => m.id),
      async (mediaId) => {
        const res = await fetch((await mediaApi.view(mediaId)).url);
        if (!res.ok) throw new Error('An attachment could not be read back');
        return new Uint8Array(await res.arrayBuffer());
      },
      pinRef.current,
    );
    await capsulesApi.patch(id, { contentDocEnc: final.contentDocEnc, baseContentSha256: pinRef.current?.hash ?? null });
    pinRef.current = final.pin;
    savePin(final.pin);
    await capsulesApi.seal(id, final.pin.hash);
    clearCache(id);
  }, [capsuleId, flush]);

  const registerRecipientToken = useCallback(
    (recipientId: string, accessToken: string) => {
      recipientTokensRef.current.set(recipientId, accessToken);
      if (capsuleId) writeRecipientTokens(capsuleId, recipientTokensRef.current);
    },
    [capsuleId],
  );

  const sendAnnounceToAll = useCallback(
    async (capsuleIdForLink: string): Promise<AnnounceResult> => {
      const recipientIds = Array.from(recipientTokensRef.current.keys());
      if (recipientIds.length === 0) {
        return { total: 0, succeeded: 0, failedRecipientIds: [] };
      }
      // A notice only. The links stay in this browser and the owner hands them over (see `buildShareLinks`).
      const results = await Promise.allSettled(
        recipientIds.map((recipientId) => recipientsApi.announce(capsuleIdForLink, recipientId)),
      );

      const failedRecipientIds: string[] = [];
      results.forEach((result, i) => {
        if (result.status === 'rejected') {
          const recipientId = recipientIds[i]!;
          failedRecipientIds.push(recipientId);
          // Promise.allSettled already stops these from becoming an unhandled
          // rejection, but silently stopping there is what let a real
          // provider/network failure disappear with no trace at all — logged
          // so it's at least visible in the browser console, and returned so
          // the caller (Composer's seal handler) can tell the difference
          // between "sealed and notified" and "sealed, notify failed."
          console.error(`Failed to announce capsule to recipient ${recipientId}:`, result.reason);
        }
      });

      // The saved tokens are kept: the owner still has to copy the links, and `forgetShareTokens` drops them
      // once they say they have.
      return { total: recipientIds.length, succeeded: recipientIds.length - failedRecipientIds.length, failedRecipientIds };
    },
    [],
  );

  const buildShareLinks = useCallback(async () => {
    const capsuleKey = capsuleKeyRef.current;
    if (!capsuleKey || !capsuleId) return [];
    return Promise.all(
      Array.from(recipientTokensRef.current.entries()).map(async ([recipientId, token]) => ({
        recipientId,
        link: await buildShareLink({ origin: window.location.origin, token, capsuleKey, capsuleId, recipientId, passphrase: linkPassphrase }),
      })),
    );
  }, [capsuleId, linkPassphrase]);

  const forgetShareTokens = useCallback((id: string) => {
    recipientTokensRef.current.clear();
    clearRecipientTokens(id);
  }, []);

  return {
    buildShareLinks,
    forgetShareTokens,
    capsule,
    contentDoc,
    files,
    setFile,
    stale,
    acceptServerVersion,
    loading,
    ready,
    autosaveStatus,
    saveRejection,
    patch,
    setContentDoc,
    flush,
    encryptedSize,
    encryptAttachment,
    linkPassphrase,
    setLinkPassphrase,
    seal,
    registerRecipientToken,
    sendAnnounceToAll,
  };
}
