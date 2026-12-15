import {
  CapsuleVerificationError,
  openAttachment,
  openOlderPassphraseSeal,
  openRecipientLetter,
  readRecipientLink,
  recipientCapsuleKey,
  type OpenedLetter,
  type ParsedLink,
} from '@tc/crypto/v2';
import type { RevealMedia, RevealResponse } from '@tc/contracts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { downloadBytes } from './binary-transfer';
import { emptyEnvelope, readEnvelope, type LetterEnvelope } from './letter-envelope';
import { readFiles, type LetterFiles } from './v2/letter';

/** Which web address the capsule was opened through. Each accepts only its own link format. */
export type LinkBase = 'c' | 'o';

/** The part after `#`, only if the URL is this capsule's link: a URL left over from another one is ignored. */
export function fragmentFor(url: string | null, base: LinkBase, token: string): string | null {
  if (!url) return null;
  const marker = `${base}/${token}`;
  const at = url.indexOf(marker);
  if (at < 0) return null;
  const rest = url.slice(at + marker.length);
  const hash = rest.indexOf('#');
  return hash >= 0 && /^\/?(\?[^#]*)?$/.test(rest.slice(0, hash)) ? rest.slice(hash) : null;
}

export function linkFromUrl(url: string | null, base: LinkBase, token: string): ParsedLink | null {
  const fragment = fragmentFor(url, base, token);
  const link = fragment ? readRecipientLink(fragment) : null;
  return link && (link.format === 'legacy') === (base === 'c') ? link : null;
}

export type RecipientKey =
  | { status: 'missing' }
  | { status: 'passphrase'; hint: string; open: (passphrase: string) => Promise<Uint8Array> }
  | { status: 'ready'; link: ParsedLink; capsuleKey: Uint8Array };

type Unlocked = Extract<RevealResponse, { status: 'unlocked' }>;

/** The key comes from the link, or from a passphrase typed here. It is never sent. */
export function useRecipientKey(url: string | null, base: LinkBase, token: string, data: Unlocked): { key: RecipientKey; unlock: (key: Uint8Array) => void } {
  const link = useMemo(() => linkFromUrl(url, base, token), [url, base, token]);
  const [typed, setTyped] = useState<Uint8Array | null>(null);
  const seal = data.passphraseSeal;

  const key = useMemo<RecipientKey>(() => {
    // Capsules made before the current format could keep a passphrase-protected key on the server.
    if (base === 'c' && seal) {
      return typed
        ? { status: 'ready', link: { format: 'legacy', capsuleKey: typed }, capsuleKey: typed }
        : { status: 'passphrase', hint: seal.hint, open: (p) => openOlderPassphraseSeal(p, seal.wrappedKeyB64) };
    }
    if (!link) return { status: 'missing' };
    if (link.format !== 'v2-passphrase') return { status: 'ready', link, capsuleKey: link.capsuleKey };
    return typed
      ? { status: 'ready', link, capsuleKey: typed }
      : { status: 'passphrase', hint: link.hint, open: (p) => recipientCapsuleKey(link, p) };
  }, [base, seal, link, typed]);

  const unlock = useCallback((next: Uint8Array) => setTyped(next), []);
  return { key, unlock };
}

export type LetterState =
  | { status: 'decrypting' }
  /** The key does not open what the server sent. */
  | { status: 'key_mismatch' }
  /** It opens, but it is not what was sealed. */
  | { status: 'unverified'; problems: string[] }
  | {
      status: 'ready';
      envelope: LetterEnvelope;
      files: LetterFiles;
      problems: string[];
      openFile: (item: RevealMedia) => Promise<Uint8Array>;
      /** False for a capsule with nothing written: no reading to report. */
      read: boolean;
    };

async function open(link: ParsedLink, capsuleKey: Uint8Array, data: Unlocked): Promise<LetterState> {
  const served = data.media.map((m) => ({ id: m.id, released: m.viewUrl === null }));
  const openFile = (opened: OpenedLetter | null) => async (item: RevealMedia) => {
    if (!opened || !item.viewUrl) throw new Error('This enclosure was released from storage');
    return openAttachment(opened, item.id, await downloadBytes(item.viewUrl));
  };
  if (data.contentDocEnc === null) {
    if (link.format !== 'legacy') return { status: 'unverified', problems: ['The sealed letter is missing.'] };
    return { status: 'ready', envelope: emptyEnvelope(), files: {}, problems: [], openFile: openFile(null), read: false };
  }
  try {
    const opened = await openRecipientLetter(link, capsuleKey, data.contentDocEnc, served);
    return {
      status: 'ready',
      envelope: readEnvelope(opened.letter),
      files: readFiles(opened.letter),
      problems: opened.problems,
      openFile: openFile(opened),
      read: true,
    };
  } catch (err) {
    return err instanceof CapsuleVerificationError ? { status: 'unverified', problems: err.problems } : { status: 'key_mismatch' };
  }
}

export function useRecipientLetter(key: RecipientKey, data: Unlocked): LetterState {
  const capsuleKey = key.status === 'ready' ? key.capsuleKey : null;
  const link = key.status === 'ready' ? key.link : null;
  const [result, setResult] = useState<{ capsuleKey: Uint8Array; contentDocEnc: string | null; state: LetterState } | null>(null);

  useEffect(() => {
    if (!capsuleKey || !link) return;
    let cancelled = false;
    open(link, capsuleKey, data).then((state) => {
      if (!cancelled) setResult({ capsuleKey, contentDocEnc: data.contentDocEnc, state });
    });
    return () => {
      cancelled = true;
    };
    // `data` is a new object on every re-check; only a changed letter is worth opening again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capsuleKey, link, data.contentDocEnc]);

  return result && result.capsuleKey === capsuleKey && result.contentDocEnc === data.contentDocEnc ? result.state : { status: 'decrypting' };
}
