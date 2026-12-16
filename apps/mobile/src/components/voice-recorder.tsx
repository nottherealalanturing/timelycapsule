import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
  type AudioRecorder,
} from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { normalizeVoiceRecording, type PickedMedia } from '../lib/media-source';
import { deleteRecordingFile } from '../lib/recording-file';
import { colors, fontSize, fontWeight, radius, space } from '../lib/tokens';

/**
 * The native-mobile port of web's `VoiceRecorder.tsx` (E1.4.6) — its own
 * header comment is the product's stated design principle, reproduced here
 * unmodified: **"Recording, as something you decide to keep."** Idle →
 * Recording → Preparing → Ready → (accepted, and control returns to the
 * caller). Nothing is enclosed the moment recording stops; the writer hears
 * the take back and explicitly decides. This is a *behavioral* port, not a
 * code port (web's `MediaRecorder`/`getUserMedia` have no RN equivalent) —
 * every stage, button, and the exact error copy below are read directly
 * from the real component, not reinvented.
 *
 * **Mounted only while open** (`compose.tsx` renders this element
 * conditionally, the same as web's `{recorderOpen ? <VoiceRecorder/> : null}`)
 * rather than an always-mounted `Modal visible={bool}` like
 * `media-source-sheet.tsx` — `useAudioRecorder`/`useAudioPlayer` create real
 * native objects the moment their hooks run, and this ticket's own
 * just-in-time discipline (Decision 18) means those objects should not
 * exist at all until the writer has actually chosen Voice, and should be
 * released the moment this component goes away for any reason (accept,
 * discard, cancel, or the screen navigating away out from under it).
 *
 * **E1.4.7 boundary:** stops at `onAccept(media: PickedMedia)` — the same
 * shape `media-source.ts`'s pickers already produce, via
 * `normalizeVoiceRecording`. No encryption, no upload, no media ticket.
 */
export type RecorderStage = 'idle' | 'recording' | 'preparing' | 'ready';

function elapsedReading(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * E1.4.11 — "a genuinely mobile-only accessibility case" (readiness audit
 * §13): a writer recording without sight of the screen has no other way to
 * know time is passing. `accessibilityLiveRegion="polite"` on the elapsed
 * `Text` (added alongside this function) only re-announces when this
 * *string's value* actually changes — the underlying `elapsedMs` ticks
 * every 200ms (`RecordingElapsed`'s own polling interval, kept exactly as
 * it was for the smooth visual counter), but rounding down to five-second
 * buckets while recording means the label itself is identical across ~25
 * consecutive ticks and only changes once every five seconds, giving a
 * periodic "5 seconds recorded"/"10 seconds recorded" cadence rather than
 * an unusable flood of an announcement per tick. Once stopped (`'ready'`),
 * the value is static, so the exact final duration is used instead of a
 * rounded one — there is no flood to guard against, and the writer likely
 * wants the real total.
 */
export function elapsedAnnouncement(ms: number, stage: RecorderStage): string {
  if (stage === 'recording') {
    return `${Math.floor(ms / 5000) * 5} seconds recorded`;
  }
  return `${Math.round(ms / 1000)} seconds recorded`;
}

/**
 * iOS only. expo-audio's `allowsRecording` defaults to false, which leaves
 * the AVAudioSession in a playback-only category, so recording cannot start.
 * It must be switched on before `prepareToRecordAsync()` and switched back
 * off as soon as recording is over: the `playAndRecord` category it selects
 * also changes playback routing, and the app is otherwise playback-only.
 * expo-audio exposes no getter for the previous mode, so "restore" means
 * returning to the library's own defaults for this field (false). Nothing
 * else in this app changes the audio mode, so that is the previous state.
 * Android has no equivalent session, and its behaviour is left untouched.
 */
async function enterRecordingAudioMode(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
}

async function leaveRecordingAudioMode(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  try {
    await setAudioModeAsync({ allowsRecording: false });
  } catch {
    // Best effort: failing to restore must never block the take or throw on unmount.
  }
}

/** Remembers whether this component switched the mode on, so it only ever switches off what it switched on. */
function useRecordingAudioMode() {
  const on = useRef(false);
  const enter = useCallback(async () => {
    on.current = true; // set first: a failed or interrupted enter must still be undone
    await enterRecordingAudioMode();
  }, []);
  const leave = useCallback(async () => {
    if (!on.current) return;
    on.current = false;
    await leaveRecordingAudioMode();
  }, []);
  return { enter, leave };
}

export interface VoiceRecorderProps {
  onAccept: (media: PickedMedia) => void;
  onCancel: () => void;
}

/**
 * `useAudioRecorderState`'s polling interval is bound to `recorder.id` for
 * the life of whatever component calls it — passing a new `interval` value
 * later does not reset it, so it cannot be paused once started. Mounted only
 * while `stage === 'recording'`, this pays for that polling exactly as long
 * as it's needed: on unmount (stage leaving `'recording'`) its `setInterval`
 * is torn down for good. This isn't just tidiness — on a real device,
 * starting playback releases the underlying native recorder object, and a
 * still-running poll then throws `ERR_USING_RELEASED_SHARED_OBJECT`
 * (confirmed via real-device testing; expo-audio's own hook has no option to
 * quiesce it otherwise).
 */
function RecordingElapsed({
  recorder,
  onTick,
  onInterrupted,
}: {
  recorder: AudioRecorder;
  onTick: (ms: number) => void;
  onInterrupted: (reason: 'stopped' | 'reset') => void;
}) {
  const recorderState = useAudioRecorderState(recorder, 200); // 200ms — matches web's own elapsed-reading cadence exactly
  const sawRecording = useRef(false);
  useEffect(() => {
    onTick(recorderState.durationMillis);
  }, [recorderState.durationMillis, onTick]);
  // iOS only. A phone call, Siri, an alarm or a media-services reset can stop the
  // native recorder underneath us. Without this the screen would stay on
  // "Recording" with a frozen timer. `sawRecording` guards against the first
  // polls arriving before the native recorder has reported that it started.
  // Android keeps its RC1 lifecycle exactly: nothing here reacts to the
  // recorder's state there, only the user's own Stop ends a recording.
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    if (recorderState.mediaServicesDidReset) {
      onInterrupted('reset');
      return;
    }
    if (recorderState.isRecording) {
      sawRecording.current = true;
      return;
    }
    if (sawRecording.current) onInterrupted('stopped');
  }, [recorderState.isRecording, recorderState.mediaServicesDidReset, onInterrupted]);
  return null;
}

export function VoiceRecorder({ onAccept, onCancel }: VoiceRecorderProps) {
  const [stage, setStage] = useState<RecorderStage>('idle');
  const [error, setError] = useState<string | null>(null);
  const [take, setTake] = useState<{ uri: string; durationMs: number } | null>(null);

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const audioMode = useRecordingAudioMode();
  // One stop at a time: the user's Stop tap and an OS interruption can land together, and a second
  // `recorder.stop()` on an already-stopped recorder would turn a good take into an error.
  const stoppingRef = useRef(false);
  // The live elapsed reading while actually recording, and the last value
  // observed before `.stop()` — read straight from `RecordingElapsed`'s
  // ticks rather than trusted to still be current once stopped. Written to
  // both a ref (for `stop()` to read synchronously) and state (to re-render
  // the on-screen timer); see `RecordingElapsed`'s own header comment for
  // why the polling that feeds this is scoped to the 'recording' stage only.
  const [liveDurationMs, setLiveDurationMs] = useState(0);
  const lastDurationRef = useRef(0);
  const handleTick = useCallback((ms: number) => {
    lastDurationRef.current = ms;
    setLiveDurationMs(ms);
  }, []);

  // Every file this sheet has produced. Whatever is not accepted is deleted. The paths are kept here because
  // the native recorder may already be released by the time they are needed.
  const filesRef = useRef(new Set<string>());
  const acceptedRef = useRef<string | null>(null);
  const closedRef = useRef(false);
  const rememberFile = useCallback(() => {
    try {
      if (recorder.uri) filesRef.current.add(recorder.uri);
    } catch {
      // Already released.
    }
  }, [recorder]);
  const deleteAbandoned = useCallback(() => {
    for (const uri of filesRef.current) if (uri !== acceptedRef.current) deleteRecordingFile(uri);
  }, []);
  /** The sheet was closed while a native call was still in flight. */
  const closedMeanwhile = useCallback(() => {
    if (!closedRef.current) return false;
    deleteAbandoned();
    void audioMode.leave();
    return true;
  }, [deleteAbandoned, audioMode]);

  const player = useAudioPlayer(take?.uri ?? null);
  const playerStatus = useAudioPlayerStatus(player);

  // Release native resources the instant this component goes away for any
  // reason — an accepted/discarded/cancelled take, or the screen
  // navigating away out from under an in-progress recording. Matches web's
  // own unmount cleanup (`stream.getTracks().forEach(t => t.stop())`,
  // `URL.revokeObjectURL`) — the RN equivalents are `recorder.stop()` and
  // `player.remove()`.
  //
  // Both are wrapped defensively: `recorder.isRecording` and `.stop()` are
  // live native property/method calls on a shared object, and real-device
  // testing confirmed starting playback can release that object out from
  // under us (Android reclaiming the input stream for the output session) —
  // a plain, uncaught property read at that point throws
  // `ERR_USING_RELEASED_SHARED_OBJECT`. An already-released object has
  // nothing left to clean up, so the error is swallowed, not surfaced.
  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
      try {
        if (recorder.isRecording) {
          // Deleted again once the recorder has finished writing.
          void Promise.resolve(recorder.stop()).then(deleteAbandoned, deleteAbandoned);
        }
      } catch {
        // Already released — nothing to stop.
      }
      try {
        player.remove();
      } catch {
        // Already released — nothing to remove.
      }
      void audioMode.leave();
      deleteAbandoned();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on unmount only, by design; recorder/player identity is stable for this component's lifetime.
  }, []);

  const start = useCallback(async () => {
    setError(null);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (closedMeanwhile()) return;
      if (!permission.granted) {
        // Exact copy from web's own catch branch — deliberately
        // non-specific (a refused permission and "no microphone at all"
        // are not usefully distinguishable to the person recording).
        setError('No microphone available, or permission was refused.');
        return;
      }
      await audioMode.enter();
      await recorder.prepareToRecordAsync();
      rememberFile();
      if (closedMeanwhile()) return;
      recorder.record();
      setStage('recording');
    } catch {
      void audioMode.leave();
      rememberFile();
      deleteAbandoned(); // back to idle: no earlier take can be accepted from here
      setError('No microphone available, or permission was refused.');
      setStage('idle');
    }
  }, [recorder, audioMode, rememberFile, deleteAbandoned, closedMeanwhile]);

  const stop = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    setStage('preparing');
    try {
      await recorder.stop();
      await audioMode.leave();
      rememberFile();
      if (closedMeanwhile()) return;
      const uri = recorder.uri;
      if (!uri) throw new Error('no uri after stop');
      setTake({ uri, durationMs: lastDurationRef.current });
      setStage('ready');
    } catch {
      void audioMode.leave();
      rememberFile();
      deleteAbandoned();
      setError("That couldn't be prepared. Try recording again.");
      setStage('idle');
    } finally {
      stoppingRef.current = false;
    }
  }, [recorder, audioMode, rememberFile, deleteAbandoned, closedMeanwhile]);

  // The OS ended the recording (call, alarm, media-services reset). A plain
  // interruption keeps what was captured so far, which the writer can listen
  // to and then keep or discard; a reset invalidates the recorder, so there is
  // nothing reliable to keep.
  const handleInterrupted = useCallback(
    (reason: 'stopped' | 'reset') => {
      if (reason === 'stopped') {
        void stop();
        return;
      }
      void audioMode.leave();
      rememberFile();
      deleteAbandoned();
      setError('The recording was interrupted. Try recording again.');
      setStage('idle');
    },
    [stop, audioMode, rememberFile, deleteAbandoned],
  );

  const handleAccept = useCallback(() => {
    if (!take) return;
    acceptedRef.current = take.uri; // the uploader owns this file from here
    onAccept(normalizeVoiceRecording(take.uri, take.durationMs));
    onCancel();
  }, [take, onAccept, onCancel]);

  const elapsedMs = stage === 'recording' ? liveDurationMs : (take?.durationMs ?? 0);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCancel}>
      {stage === 'recording' ? <RecordingElapsed recorder={recorder} onTick={handleTick} onInterrupted={handleInterrupted} /> : null}
      <Pressable style={styles.backdrop} onPress={onCancel} accessibilityLabel="Dismiss" accessibilityRole="button" />
      <View style={styles.sheet}>
        <View style={styles.header}>
          <View style={styles.headerLabel}>
            {stage === 'recording' ? <View style={styles.recordingDot} accessibilityElementsHidden /> : null}
            <Text style={styles.stageLabel} accessibilityLiveRegion="polite">
              {stage === 'recording' ? 'Recording' : stage === 'preparing' ? 'Preparing' : stage === 'ready' ? 'Ready' : 'Voice recording'}
            </Text>
          </View>
          {stage === 'recording' || stage === 'ready' ? (
            <Text style={styles.elapsed} accessibilityLiveRegion="polite" accessibilityLabel={elapsedAnnouncement(elapsedMs, stage)}>
              {elapsedReading(elapsedMs)}
            </Text>
          ) : null}
        </View>

        {stage === 'ready' && take ? (
          <Pressable
            onPress={() => (playerStatus.playing ? player.pause() : player.play())}
            accessibilityRole="button"
            accessibilityLabel={playerStatus.playing ? 'Pause' : 'Play'}
            style={styles.playButton}
          >
            <Text style={styles.playButtonLabel}>{playerStatus.playing ? '‖ Pause' : '▶ Play'}</Text>
          </Pressable>
        ) : null}

        {error ? (
          <Text style={styles.errorText} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}

        <View style={styles.actions}>
          {stage === 'idle' ? (
            <>
              <Pressable onPress={() => void start()} accessibilityRole="button" accessibilityLabel="Start recording" style={styles.primaryButton}>
                <Text style={styles.primaryButtonLabel}>Start recording</Text>
              </Pressable>
              <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel" style={styles.ghostButton}>
                <Text style={styles.ghostButtonLabel}>Cancel</Text>
              </Pressable>
            </>
          ) : null}

          {stage === 'recording' ? (
            <Pressable onPress={() => void stop()} accessibilityRole="button" accessibilityLabel="Stop recording" style={styles.primaryButton}>
              <Text style={styles.primaryButtonLabel}>Stop</Text>
            </Pressable>
          ) : null}

          {stage === 'ready' && take ? (
            <>
              <Pressable onPress={handleAccept} accessibilityRole="button" accessibilityLabel="Enclose this" style={styles.primaryButton}>
                <Text style={styles.primaryButtonLabel}>Enclose this</Text>
              </Pressable>
              <Pressable onPress={() => void start()} accessibilityRole="button" accessibilityLabel="Record again" style={styles.ghostButton}>
                <Text style={styles.ghostButtonLabel}>Record again</Text>
              </Pressable>
              <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel="Discard" style={styles.ghostButton}>
                <Text style={styles.ghostButtonLabel}>Discard</Text>
              </Pressable>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(22, 24, 26, 0.4)' },
  sheet: {
    backgroundColor: colors.overlay,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    padding: space[4],
    gap: space[3],
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerLabel: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  recordingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.danger },
  stageLabel: {
    fontSize: fontSize.caption,
    fontWeight: fontWeight.medium,
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  elapsed: { fontSize: fontSize.body, color: colors.ink, fontVariant: ['tabular-nums'] },
  playButton: { alignSelf: 'flex-start', paddingVertical: space[2] },
  playButtonLabel: { fontSize: fontSize.bodyLarge, fontWeight: fontWeight.medium, color: colors.brass },
  errorText: { fontSize: fontSize.body, color: colors.danger },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[3] },
  primaryButton: {
    backgroundColor: colors.brass,
    borderRadius: radius.input,
    paddingVertical: space[3],
    paddingHorizontal: space[4],
  },
  primaryButtonLabel: { fontSize: fontSize.body, fontWeight: fontWeight.semibold, color: colors.onAccent },
  ghostButton: { paddingVertical: space[3], paddingHorizontal: space[2] },
  ghostButtonLabel: { fontSize: fontSize.body, fontWeight: fontWeight.medium, color: colors.muted },
});
