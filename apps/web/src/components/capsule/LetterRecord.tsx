'use client';

import type { Capsule } from '@tc/contracts';
import { openCapsuleKey, openOwnerLetter, StaleDraftError } from '@tc/crypto/v2';
import { Button, Record } from '@tc/ui-web';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { capsulesApi, mediaApi } from '../../lib/api-client';
import { openEnclosure } from '../../lib/enclosure-media';
import { encryptReply, type ReplyThread } from '../../lib/reply-crypto';
import { readFiles, withFileInfo } from '../../lib/v2/letter';
import { loadPin, savePin } from '../../lib/v2/pins';
import { Correspondence } from '../reply/Correspondence';
import { EnclosureViewer } from '../enclosure/EnclosureViewer';
import { envelopeText } from '../../lib/letter-envelope';
import { useKeys } from '../../lib/keys-context';
import { KeyGate } from '../KeyGate';

/**
 * Reads both the V2 letter envelope and the bare document older capsules
 * hold — an owner must never meet a blank screen because the shape changed
 * after their capsule was sealed.
 */
const renderDoc = envelopeText;

/**
 * The letter, on paper, as the thing the page is about.
 *
 * It used to live behind a "Contents" tab, in a bordered box in the
 * instrument register, three clicks of equal weight from "Activity". That is
 * a database record with a text column. The letter is the object in custody,
 * so it takes the record register (`05`) and it is the first thing on the
 * page after the reading of the wait.
 *
 * The record is always present, and what it holds depends on where the
 * capsule is:
 *
 *   - **Withheld** while a capsule to yourself is still sealed. Not an error
 *     and not an empty state — the withholding *is* the product, so the sheet
 *     is there and states plainly why it is blank.
 *   - **Closed** when the master key is not in memory. The key is never
 *     persisted (zero-access), so this is the ordinary case after a refresh.
 *     Reading is an action the owner takes rather than a password prompt
 *     thrown at them on load.
 *   - **Open** — the letter, and whatever travels with it.
 */
export function LetterRecord({ capsule }: { capsule: Capsule }) {
  const { keys } = useKeys();
  const [unlocking, setUnlocking] = useState(false);

  // `07 §V.6` — a capsule to yourself keeps its own secret until it opens.
  const withheld = capsule.type === 'self' && capsule.state === 'sealed';
  // "One reading only" — the record genuinely no longer exists server-side
  // (`contentDocEnc` is null, enclosures and replies deleted) once this is
  // true. Checked ahead of the master-key gate below: there is nothing left
  // to unlock, so asking for a password here would promise a letter this
  // page can no longer produce.
  const destroyed = capsule.expiryStrict && capsule.state === 'expired';

  if (destroyed) {
    return (
      <RecordBed>
        <Record as="article">
          <p className="text-[var(--color-text-secondary)]">
            Destroyed. This was sealed as one reading only — it was destroyed the moment it was read, and there is
            no copy anywhere, including here.
          </p>
        </Record>
      </RecordBed>
    );
  }

  if (withheld) {
    return (
      <RecordBed>
        <Record as="article">
          <p className="text-[var(--color-text-secondary)]">
            Sealed to yourself. What is inside stays unread until it opens — that is the whole of what you asked
            for.
          </p>
        </Record>
      </RecordBed>
    );
  }

  if (!keys && !unlocking) {
    return (
      <RecordBed>
        <Record as="article" className="flex flex-col items-start gap-4">
          <p className="text-[var(--color-text-secondary)]">
            Closed. The key that opens this stays on your device and we never hold it, so it is asked for again
            after every refresh.
          </p>
          <Button variant="secondary" size="sm" onClick={() => setUnlocking(true)}>
            Read it
          </Button>
        </Record>
      </RecordBed>
    );
  }

  return (
    <KeyGate>
      <OpenLetter capsule={capsule} />
    </KeyGate>
  );
}

/**
 * The instrument ground the record lies on. Gate 1's first rule — a record is
 * an object, never a background — so the surround stays visible on all four
 * sides at every breakpoint.
 */
function RecordBed({ children }: { children: React.ReactNode }) {
  return <div className="rounded-[var(--radius-record)] bg-[var(--color-bg-primary)] p-3 sm:p-5">{children}</div>;
}

function OpenLetter({ capsule }: { capsule: Capsule }) {
  const { keys } = useKeys();
  const queryClient = useQueryClient();

  const { data: served } = useQuery({
    queryKey: ['media', capsule.id],
    queryFn: async () => (await mediaApi.list(capsule.id)).data,
  });

  const { data: threads = [] } = useQuery({
    queryKey: ['replies', capsule.id],
    queryFn: async () => (await capsulesApi.replies(capsule.id)).data,
  });

  // The capsule key and the opened letter, held for this render only and dropped with the keys.
  const { data: view, isLoading, error } = useQuery({
    queryKey: ['capsule-contents', capsule.id, capsule.contentDocEnc, served?.map((m) => `${m.id}:${m.status}`)],
    queryFn: async () => {
      if (!capsule.ownerKeyWrap || !keys || !served) return null;
      const capsuleKey = await openCapsuleKey(keys, capsule.id, capsule.ownerKeyWrap);
      const opened = await openOwnerLetter(
        keys,
        capsule.id,
        { state: capsule.state, ownerKeyWrap: capsule.ownerKeyWrap, contentDocEnc: capsule.contentDocEnc },
        served.filter((m) => m.status === 'ready' || m.status === 'released').map((m) => ({ id: m.id, released: m.status === 'released' })),
        keys.kind === 'v2' ? loadPin(capsule.id) : null,
      );
      if (opened.pin) savePin(opened.pin);
      return { capsuleKey, opened };
    },
    enabled: Boolean(keys && served),
    gcTime: 0,
    retry: false,
  });
  const letter = view ? renderDoc(view.opened.letter) : null;
  const media = (served ?? []).map((item) => withFileInfo(item, readFiles(view?.opened.letter)));

  function threadFor(recipientId: string): ReplyThread | null {
    if (!view || !keys) return null;
    return keys.kind === 'legacy'
      ? { older: true, capsuleKey: view.capsuleKey }
      : { older: false, capsuleKey: view.capsuleKey, capsuleId: capsule.id, recipientId };
  }

  async function sendReply(recipientId: string, text: string) {
    const thread = threadFor(recipientId);
    if (!thread) throw new Error('Capsule is locked');
    await capsulesApi.reply(capsule.id, recipientId, await encryptReply(thread, 'owner', text));
    await queryClient.invalidateQueries({ queryKey: ['replies', capsule.id] });
  }

  const paragraphs = (letter ?? '').split('\n').filter((line) => line.trim().length > 0);

  return (
    <RecordBed>
      <Record as="article" className="flex flex-col gap-6">
        {isLoading ? (
          // No shimmer, no spinner (`07 §XVI`) — a held line that states what
          // is happening once, in the register it is happening on.
          <p className="text-[var(--color-text-secondary)]">Opening.</p>
        ) : error ? (
          <p role="alert" className="text-[var(--color-danger)]">
            {error instanceof StaleDraftError
              ? 'This device has seen a newer version of this letter than the server is offering. It is not shown as yours.'
              : 'This could not be opened with your keys, or what is stored is not what was sealed.'}
          </p>
        ) : paragraphs.length > 0 ? (
          <div className="flex flex-col gap-4">
            {paragraphs.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        ) : (
          <p className="text-[var(--color-text-secondary)]">Nothing was written.</p>
        )}

        {view && view.opened.problems.length > 0 ? (
          <div role="alert" className="text-[length:var(--text-body-s)] text-[var(--color-danger)]">
            {view.opened.problems.map((problem) => (
              <p key={problem}>{problem}</p>
            ))}
          </div>
        ) : null}

        {media.length > 0 ? (
          <div className="flex flex-col gap-3 border-t border-[var(--color-rule)] pt-5">
            <span className="font-[family-name:var(--font-mono)] text-[length:var(--text-caption)] uppercase tracking-[0.14em] text-[var(--color-text-secondary)]">
              Enclosed
            </span>
            {/* The same viewer the recipient gets. The owner used to open an
                enclosure in a new browser tab — which is to say, outside the
                letter it belongs to, in a window the product does not own. */}
            {media.map((item) => (
              <EnclosureViewer
                key={item.id}
                // A released enclosure keeps its place in the record and
                // says what happened to it (M4). Before this, the row was
                // still listed but its Open button called a view endpoint
                // that answered "still uploading or processing" — a false
                // explanation for a capsule whose bytes were deliberately
                // reclaimed years earlier.
                enclosure={{ ...item, released: item.status === 'released', releasedAt: item.releasedAt }}
                allowDownload={capsule.allowDownload}
                load={async () => {
                  if (!view) throw new Error('Capsule is locked');
                  const { url } = await mediaApi.view(item.id);
                  return openEnclosure(url, view.opened, item.id);
                }}
              />
            ))}
          </div>
        ) : null}

        {/*
          What came back, under what went out.

          The replies live inside the record with the letter that provoked
          them, after the enclosures, in the order the capsule was read: the
          words, the things that travelled with them, then the answer. A
          separate "messages" screen would sever an answer from the thing it
          answers, and a reply to a letter written ten years ago is close to
          meaningless without the letter beside it.
        */}
        {threads.map((thread) => (
          <Correspondence
            key={thread.recipientId}
            replies={thread.replies}
            thread={threadFor(thread.recipientId)}
            theirName={thread.recipientLabel ?? 'Them'}
            viewerIs="sender"
            // Writing back is possible only once the capsule has opened —
            // before that the recipient has not read the letter, so there is
            // nothing yet to be answering.
            // An older capsule has no sender replies: only the recipient can still write, through their link.
            onSend={capsule.state === 'unlocked' && view && keys?.kind === 'v2' ? (text) => sendReply(thread.recipientId, text) : undefined}
          />
        ))}
      </Record>
    </RecordBed>
  );
}
