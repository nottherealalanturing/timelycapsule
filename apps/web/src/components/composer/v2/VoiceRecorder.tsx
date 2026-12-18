'use client';

import { Button, Hallmark } from '@tc/ui-web';
import { useEffect, useRef, useState } from 'react';
import {
  formatOfRecorded,
  pickRecordingFormat,
  recordingFileName,
  type RecordingFormat,
} from '../../../lib/v2/recording-format';

/**
 * Recording, as something you decide to keep.
 *
 * Idle → Recording → Preparing → Ready → (accepted, and then the shared
 * enclosure lifecycle takes over).
 *
 * The old recorder had two states and no decision in it: pressing stop
 * encrypted and sent the take immediately, so the most personal thing anyone
 * puts in a capsule was also the only one they could never hear back, change
 * their mind about, or do again. It was the least deliberate interaction in a
 * product whose entire subject is deliberation. Nothing here becomes part of
 * the letter until the writer says so.
 */
type RecorderStage = 'idle' | 'recording' | 'preparing' | 'ready';

function elapsedReading(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

const UNSUPPORTED_FORMAT =
  "This browser can't record audio in a format TimelyCapsule can keep. Try another browser, or attach an audio file instead.";

export function VoiceRecorder({ onAccept, onCancel }: { onAccept: (file: File) => void; onCancel: () => void }) {
  const [stage, setStage] = useState<RecorderStage>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [take, setTake] = useState<{ file: File; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const takeUrlRef = useRef<string | null>(null);

  // A take that is never accepted still holds an object URL. Released on
  // unmount so re-recording a dozen times doesn't leak a dozen blobs.
  useEffect(() => {
    return () => {
      if (takeUrlRef.current) URL.revokeObjectURL(takeUrlRef.current);
      recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // The elapsed reading, ticking only while there is something to count. It is
  // the recorder's instrument: mono and tabular, the same idiom as the Dual
  // Clock, because it is the same kind of fact.
  useEffect(() => {
    if (stage !== 'recording') return;
    const timer = setInterval(() => setElapsedMs(Date.now() - startedAtRef.current), 200);
    return () => clearInterval(timer);
  }, [stage]);

  async function start() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Ask the browser for the most widely playable format it can record. If it names none of ours it records in its
      // own default, and what that really is is read back below and checked before anything is labelled.
      const preferred = pickRecordingFormat(
        typeof MediaRecorder.isTypeSupported === 'function' ? (type) => MediaRecorder.isTypeSupported(type) : undefined,
      );
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred.mime } : undefined);
      } catch {
        stream.getTracks().forEach((t) => t.stop());
        setError(UNSUPPORTED_FORMAT);
        setStage('idle');
        return;
      }
      const recorded: RecordingFormat | null = formatOfRecorded(recorder.mimeType) ?? preferred;
      if (!recorded) {
        // Recording is possible but in a format the API does not accept, and calling it something else would be a lie.
        stream.getTracks().forEach((t) => t.stop());
        setError(UNSUPPORTED_FORMAT);
        setStage('idle');
        return;
      }
      chunksRef.current = [];
      recorder.ondataavailable = (e) => chunksRef.current.push(e.data);
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        // Assembling the chunks into one playable object is real work with a
        // real duration on a long take, so it is named rather than hidden in
        // the gap between pressing stop and something appearing.
        setStage('preparing');
        // Labelled with what was recorded: the recorder's own final type if it names one of ours, else what was asked for.
        const format = formatOfRecorded(recorder.mimeType) ?? recorded;
        const blob = new Blob(chunksRef.current, { type: format.mime });
        const file = new File([blob], recordingFileName(format, Date.now()), { type: format.mime });
        const url = URL.createObjectURL(blob);
        if (takeUrlRef.current) URL.revokeObjectURL(takeUrlRef.current);
        takeUrlRef.current = url;
        setTake({ file, url });
        setStage('ready');
      };
      startedAtRef.current = Date.now();
      setElapsedMs(0);
      recorder.start();
      recorderRef.current = recorder;
      setStage('recording');
    } catch {
      // Almost always a refused microphone permission. Stated, because the
      // browser's own prompt has already gone by the time this shows.
      setError('No microphone available, or permission was refused.');
      setStage('idle');
    }
  }

  function stop() {
    recorderRef.current?.stop();
    recorderRef.current = null;
  }

  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-input)] border border-[var(--color-rule)] px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2.5">
          {stage === 'recording' ? (
            <>
              {/*
                A recording light: static, and red because that is the oldest
                convention in recording equipment.
                
                It does not pulse. The brief asked for one, but `07 §VI.3` —
                enforced by a lint rule in this repo — bans pulse outright on
                the grounds that nothing may read as loading, and a blinking
                dot is exactly the shape a loading indicator takes. The
                liveness is carried instead by the figure beside it, which
                advances five times a second because time is genuinely
                passing. That is the same thing the Dual Clock does, it is
                unambiguous, and it survives `prefers-reduced-motion` intact —
                a pulse would not have.
              */}
              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-danger)]" />
              <Hallmark>Recording</Hallmark>
            </>
          ) : (
            <Hallmark>{stage === 'preparing' ? 'Preparing' : stage === 'ready' ? 'Ready' : 'Voice recording'}</Hallmark>
          )}
        </span>

        {stage === 'recording' || stage === 'ready' ? (
          <span className="font-[family-name:var(--font-mono)] text-[length:var(--text-body-s)] tabular-nums text-foreground">
            {elapsedReading(elapsedMs)}
          </span>
        ) : null}
      </div>

      {stage === 'ready' && take ? (
        // Heard back before it is kept. A plain audio element on a local blob:
        // nothing has left this device yet, and nothing will until Enclose.
        <audio src={take.url} controls className="w-full" />
      ) : null}

      {error ? (
        <p role="alert" className="text-[length:var(--text-body-s)] text-[var(--color-danger)]">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {stage === 'idle' ? (
          <>
            <Button type="button" size="sm" onClick={() => void start()}>
              Start recording
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          </>
        ) : null}

        {stage === 'recording' ? (
          <Button type="button" size="sm" onClick={stop}>
            Stop
          </Button>
        ) : null}

        {stage === 'ready' && take ? (
          <>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onAccept(take.file);
                onCancel();
              }}
            >
              Enclose this
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => void start()}>
              Record again
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
              Discard
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}
