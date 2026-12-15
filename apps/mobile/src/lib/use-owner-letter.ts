import type { Capsule, MediaItem } from '@tc/contracts';
import { openAttachment, openCapsuleKey, openOwnerLetter, StaleDraftError } from '@tc/crypto/v2';
import { useCallback, useEffect, useState } from 'react';
import { capsulesApi, mediaApi } from './api-client';
import { downloadBytes } from './binary-transfer';
import { useKeys } from './keys-context';
import { readEnvelope, type LetterEnvelope } from './letter-envelope';
import { readFiles, withFileInfo } from './v2/letter';
import { forgetPin, loadPin, savePin } from './v2/pins';

export interface OwnerLetter {
  envelope: LetterEnvelope;
  capsuleKey: Uint8Array;
  /** Downloads and opens one file, checked against what was sealed. */
  openFile: (mediaId: string) => Promise<Uint8Array>;
  /** Stored files, with the names the letter gives them. */
  media: MediaItem[];
  problems: string[];
}

export type OwnerLetterState =
  | { phase: 'closed' }
  | { phase: 'decrypting' }
  | { phase: 'failed' }
  | { phase: 'stale' }
  | { phase: 'ok'; letter: OwnerLetter };

/** The owner's reading of their own capsule, with the same checks the website makes. */
export function useOwnerLetter(capsule: Capsule | null): { state: OwnerLetterState; acceptServerVersion: () => void } {
  const { keys } = useKeys();
  const [result, setResult] = useState<{ capsule: Capsule; attempt: number; state: OwnerLetterState } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!capsule || !keys || !capsule.contentDocEnc || !capsule.ownerKeyWrap) return;
    let cancelled = false;
    (async (): Promise<OwnerLetterState> => {
      const ownerKeyWrap = capsule.ownerKeyWrap!;
      const { data } = await capsulesApi.media(capsule.id);
      const stored = data.filter((m) => m.status === 'ready' || m.status === 'released');
      const opened = await openOwnerLetter(
        keys,
        capsule.id,
        { state: capsule.state, ownerKeyWrap, contentDocEnc: capsule.contentDocEnc },
        stored.map((m) => ({ id: m.id, released: m.status === 'released' })),
        await loadPin(capsule.id),
      );
      if (opened.pin) await savePin(opened.pin);
      const files = readFiles(opened.letter);
      return {
        phase: 'ok',
        letter: {
          envelope: readEnvelope(opened.letter),
          capsuleKey: await openCapsuleKey(keys, capsule.id, ownerKeyWrap),
          openFile: async (mediaId) => openAttachment(opened, mediaId, await downloadBytes((await mediaApi.view(mediaId)).url)),
          media: stored.map((m) => withFileInfo(m, files)),
          problems: opened.problems,
        },
      };
    })()
      .catch((err): OwnerLetterState => ({ phase: err instanceof StaleDraftError ? 'stale' : 'failed' }))
      .then((state) => {
        if (!cancelled) setResult({ capsule, attempt, state });
      });
    return () => {
      cancelled = true;
    };
  }, [capsule, keys, attempt]);

  const acceptServerVersion = useCallback(() => {
    if (!capsule) return;
    void forgetPin(capsule.id).then(() => setAttempt((n) => n + 1));
  }, [capsule]);

  const state: OwnerLetterState = !keys
    ? { phase: 'closed' }
    : result && result.capsule === capsule && result.attempt === attempt
      ? result.state
      : { phase: 'decrypting' };

  return { state, acceptServerVersion };
}
