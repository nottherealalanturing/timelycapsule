'use client';

import type { Capsule, PatchCapsuleRequest } from '@tc/contracts';
import {
  buildSealedLetter,
  buildShareLink,
  encryptAttachment as sealAttachment,
  newGuestCapsuleKey,
  RAW_KEY_OVERHEAD,
  restoreGuestCapsuleKey,
  type DraftPin,
} from '@tc/crypto/v2';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError, guestApi } from './api-client';
import { setGuestCapsule } from './guest-store';
import { emptyEnvelope } from './letter-envelope';
import type { AutosaveStatus, CapsuleDraft } from './use-capsule-draft';
import { sealableLetter, type FileInfo, type LetterFiles } from './v2/letter';

const GUEST_DRAFT_KEY = 'tc-guest-draft';

/**
 * A guest's draft, satisfying the same `CapsuleDraft` interface the
 * authenticated composer uses.
 *
 * This is the whole point of the interface. The landing page's flow and the
 * signed-in composer render the *same* components; the only differences are
 * what backs the draft and which capabilities are switched on. Previously
 * `/try` carried its own composer — a plain textarea, its own gradient
 * presets, its own date inputs — and the two drifted apart immediately,
 * because nothing structurally stopped them.
 *
 * The letter itself still lives only in session storage until seal — there is
 * no server-side draft for it, and nothing here changes that. **Media is
 * different (M5).** A file has to go somewhere the instant it's chosen, so a
 * guest who encloses anything needs a real capsule row and a real capsule key
 * well before the final "Seal capsule" press — `ensureMediaCapsule` below is
 * that: created once, on whichever comes first (the first enclosure, or
 * seal), and cached in this same session-storage blob so a reload doesn't
 * mint a second one. Session rather than local storage, still — an abandoned
 * draft (media attached or not) should not outlive the tab, matching `01
 * §4.1b`'s "deliberately ephemeral until claimed."
 */

const BLANK: Partial<Capsule> = {
  id: 'guest-draft',
  title: null,
  type: 'personal',
  state: 'draft',
  unlockMode: 'absolute',
  unlockAt: null,
  unlockLocal: null,
  recurrence: null,
  seals: [],
  cover: null,
  expiresAfter: null,
  expiryStrict: false,
  breakGlass: 'disabled',
  recipientsVisible: false,
  allowDownload: true,
  announceOnSeal: false,
  requireRecipientVerification: false,
  sizeBytes: 0,
  contentDocEnc: null,
  ownerKeyWrap: null,
};

/** The real, server-side capsule a guest's media (and eventually letter) lands in — absent until first needed. */
interface StoredMediaCapsule {
  capsuleId: string;
  recipientToken: string;
  recipientId: string;
  /** The capsule key as `newGuestCapsuleKey` records it. */
  keyRecord: string;
  /** The version the server holds, after an attempt to seal. */
  pin?: DraftPin | null;
}

interface StoredGuestDraft {
  capsule: Partial<Capsule>;
  contentDoc: unknown;
  files?: LetterFiles;
  mediaCapsule?: StoredMediaCapsule | null;
}

function read(): StoredGuestDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(GUEST_DRAFT_KEY);
    return raw ? (JSON.parse(raw) as StoredGuestDraft) : null;
  } catch {
    return null;
  }
}

function write(value: StoredGuestDraft): void {
  try {
    sessionStorage.setItem(GUEST_DRAFT_KEY, JSON.stringify(value));
  } catch {
    // A full or unavailable store is not worth interrupting the writer over.
  }
}

export function clearGuestDraft(): void {
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem(GUEST_DRAFT_KEY);
}

export interface GuestDraft extends CapsuleDraft {
  /** The letter envelope, for the seal step to encrypt. */
  envelope: unknown;
  /** Set once a real capsule exists server-side — null for a pure-text draft that hasn't enclosed anything or sealed yet. */
  mediaCapsuleId: string | null;
  /**
   * Creates the real server-side capsule and its capsule key on first call,
   * and returns the cached pair on every call after — including across a
   * reload. A media ticket needs a real `capsuleId` to attach to, and
   * encrypting a file needs a real key.
   */
  ensureMediaCapsule: () => Promise<{ capsuleId: string; recipientToken: string; capsuleKey: Uint8Array }>;
  /** Writes the letter with the list of what is enclosed, seals it, and returns the recipient link. */
  sealGuest: (unlockAt?: string) => Promise<{ capsuleId: string; url: string }>;
}

/**
 * True when an older version of the app had already made a capsule for this draft (a file was enclosed, nothing
 * sealed). That capsule cannot be finished, and it holds the session's one place, so a new session is needed.
 */
export function needsFreshGuestSession(): boolean {
  const mediaCapsule = read()?.mediaCapsule;
  return Boolean(mediaCapsule && !mediaCapsule.keyRecord);
}

export function useGuestDraft(guestToken: string | null): GuestDraft {
  // Capsule and letter are held together so persistence is one write of one
  // consistent pair. Keeping them in separate states meant the only way to save
  // both was to read one from inside the other's updater, and a state updater
  // that performs side effects runs twice under StrictMode.
  const [state, setState] = useState<StoredGuestDraft>(() => ({
    capsule: BLANK,
    contentDoc: emptyEnvelope(),
    files: {},
    mediaCapsule: null,
  }));
  const [loading, setLoading] = useState(true);
  const [autosaveStatus, setAutosaveStatus] = useState<AutosaveStatus>('idle');
  const restored = useRef(false);

  // Mirrors `use-capsule-draft.ts`'s own `contentDocRef` pattern: read from a
  // ref inside callbacks rather than depending on `state`, so
  // `ensureMediaCapsule`'s identity stays stable across every keystroke
  // instead of churning on every render. Synced via an effect, not written
  // inline during render (`react-hooks/refs` — a ref is an escape hatch for
  // event handlers/effects, not a place to stash a render-time value).
  const stateRef = useRef(state);
  const guestTokenRef = useRef(guestToken);
  useEffect(() => {
    stateRef.current = state;
    guestTokenRef.current = guestToken;
  }, [state, guestToken]);
  // Collapses a burst of near-simultaneous calls (e.g. two files dropped at
  // once, both racing to be the one that creates the capsule) into a single
  // creation — the second caller awaits the first's in-flight promise
  // instead of starting a second `createCapsule` that the server would
  // reject anyway (one capsule per guest session).
  const creatingRef = useRef<Promise<{ capsuleId: string; recipientToken: string; capsuleKey: Uint8Array }> | null>(null);

  // Restore on mount, deferred — an effect body must not call setState
  // synchronously, the same constraint useCapsuleDraft works under.
  useEffect(() => {
    const timer = setTimeout(() => {
      const stored = read();
      // A capsule saved by an older version of the app has no new-format key; it is left behind, not reused.
      if (stored) {
        const mediaCapsule = stored.mediaCapsule?.keyRecord ? stored.mediaCapsule : null;
        setState({ capsule: { ...BLANK, ...stored.capsule }, contentDoc: stored.contentDoc, files: stored.files ?? {}, mediaCapsule });
      }
      restored.current = true;
      setLoading(false);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  // Persisting in an effect keeps the updaters pure and means one write per
  // settled state rather than one per keystroke path.
  useEffect(() => {
    if (!restored.current) return;
    write(state);
    setAutosaveStatus('saved');
  }, [state]);

  const patch = useCallback((fields: PatchCapsuleRequest) => {
    setAutosaveStatus('pending');
    setState((prev) => ({ ...prev, capsule: { ...prev.capsule, ...fields } }));
  }, []);

  const setContentDoc = useCallback((doc: unknown) => {
    setAutosaveStatus('pending');
    setState((prev) => ({ ...prev, contentDoc: doc }));
  }, []);

  const ensureMediaCapsule = useCallback(async () => {
    const cached = stateRef.current.mediaCapsule;
    if (cached) {
      return { capsuleId: cached.capsuleId, recipientToken: cached.recipientToken, capsuleKey: restoreGuestCapsuleKey(cached.keyRecord, cached.capsuleId) };
    }
    if (creatingRef.current) return creatingRef.current;

    const token = guestTokenRef.current;
    if (!token) {
      throw new Error('Guest session is not ready yet — try again in a moment');
    }

    const promise = (async () => {
      const created = await guestApi.createCapsule(token, {});
      const { capsuleKey, record } = newGuestCapsuleKey(created.id);
      const mediaCapsule: StoredMediaCapsule = {
        capsuleId: created.id,
        recipientToken: created.recipientToken!,
        recipientId: created.recipientId!,
        keyRecord: record,
      };
      // Written at once, not on the next render: the capsule cannot be made a second time.
      stateRef.current = { ...stateRef.current, mediaCapsule };
      write(stateRef.current);
      setState((prev) => ({ ...prev, mediaCapsule }));
      return { capsuleId: mediaCapsule.capsuleId, recipientToken: mediaCapsule.recipientToken, capsuleKey };
    })();

    creatingRef.current = promise;
    try {
      return await promise;
    } finally {
      creatingRef.current = null;
    }
  }, []);

  const setFile = useCallback((mediaId: string, info: FileInfo | null) => {
    setState((prev) => {
      const files = { ...prev.files };
      if (info) files[mediaId] = info;
      else delete files[mediaId];
      return { ...prev, files };
    });
  }, []);

  const sealGuest = useCallback(async (unlockAt?: string) => {
    const token = guestTokenRef.current;
    if (!token) throw new Error('Guest session is not ready yet');
    const { capsuleId, recipientToken, capsuleKey } = await ensureMediaCapsule();
    const stored = stateRef.current.mediaCapsule!;
    const { capsule, contentDoc, files = {} } = stateRef.current;
    const media = (await guestApi.media.list(token, capsuleId)).data;
    if (media.some((m) => m.status !== 'ready')) {
      throw new ApiClientError('upload_incomplete', 'Media is still uploading or processing', 409);
    }
    const written = await buildSealedLetter(
      capsuleKey,
      capsuleId,
      sealableLetter(contentDoc, files),
      [...media].sort((a, b) => a.position - b.position).map((m) => m.id),
      async (mediaId) => {
        const res = await fetch((await guestApi.media.view(token, mediaId)).url);
        if (!res.ok) throw new Error('An attachment could not be read back');
        return new Uint8Array(await res.arrayBuffer());
      },
      stored.pin ?? null,
    );
    // The server accepts the write only against the version it holds; guest capsules have one writer.
    await guestApi.patchCapsule(token, capsuleId, {
      title: capsule.title ?? null,
      cover: capsule.cover ?? null,
      contentDocEnc: written.contentDocEnc,
      unlockAt: unlockAt ?? capsule.unlockAt ?? null,
      baseContentSha256: stored.pin?.hash ?? null,
    });
    const mediaCapsule = { ...stored, pin: written.pin };
    stateRef.current = { ...stateRef.current, mediaCapsule };
    write(stateRef.current);
    setState((prev) => ({ ...prev, mediaCapsule }));
    await guestApi.sealCapsule(token, capsuleId, written.pin.hash);

    setGuestCapsule({ capsuleId, recipientToken, recipientId: stored.recipientId, keyRecord: stored.keyRecord });
    const url = await buildShareLink({ origin: window.location.origin, token: recipientToken, capsuleKey, capsuleId, recipientId: stored.recipientId, passphrase: null });
    return { capsuleId, url };
  }, [ensureMediaCapsule]);

  return {
    capsule: state.capsule as Capsule,
    contentDoc: state.contentDoc,
    envelope: state.contentDoc,
    mediaCapsuleId: state.mediaCapsule?.capsuleId ?? null,
    files: state.files ?? {},
    setFile,
    stale: false,
    acceptServerVersion: () => {},
    loading,
    ready: !loading,
    autosaveStatus,
    // A guest draft's letter lives in session storage until seal — there is
    // no server to refuse it while writing.
    saveRejection: null,
    patch,
    setContentDoc,
    flush: async () => {},
    ensureMediaCapsule,
    encryptedSize: (plainBytes: number) => plainBytes + RAW_KEY_OVERHEAD,
    encryptAttachment: async (mediaId: string, bytes: Uint8Array) => {
      const { capsuleId, capsuleKey } = await ensureMediaCapsule();
      return (await sealAttachment(capsuleKey, capsuleId, bytes, mediaId)).blob;
    },
    linkPassphrase: null,
    setLinkPassphrase: () => {},
    seal: async () => void (await sealGuest()),
    sealGuest,
    registerRecipientToken: () => {},
    sendAnnounceToAll: async () => ({ total: 0, succeeded: 0, failedRecipientIds: [] }),
    buildShareLinks: async () => [],
    forgetShareTokens: () => {},
  };
}
