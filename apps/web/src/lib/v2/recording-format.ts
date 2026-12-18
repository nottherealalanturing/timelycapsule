/**
 * Which audio format the browser records in, and how the take is labelled.
 *
 * The browser decides what a `MediaRecorder` produces, and it differs: Safari records MP4/AAC, Chrome and Edge WebM,
 * Firefox WebM or Ogg. The recorder used to call everything `audio/webm` / `.webm`, which was wrong for Safari and
 * Firefox and left phones that cannot play WebM (iPhones) with no way to tell a playable file from a broken one.
 *
 * The order is a preference, not a browser check: MP4 first because every phone plays it, then WebM, then Ogg. Each
 * type is the exact key the API's media allow-list (`apps/api/src/modules/media/mime.ts`) accepts, so a take is never
 * refused for its type. Capability is asked of the browser with `MediaRecorder.isTypeSupported`, never guessed from
 * its name.
 */
export interface RecordingFormat {
  mime: 'audio/mp4' | 'audio/webm' | 'audio/ogg';
  extension: 'm4a' | 'webm' | 'ogg';
}

export const RECORDING_FORMATS: readonly RecordingFormat[] = [
  { mime: 'audio/mp4', extension: 'm4a' },
  { mime: 'audio/webm', extension: 'webm' },
  { mime: 'audio/ogg', extension: 'ogg' },
];

/** The first preferred format the browser says it can record, or null if it names none (or cannot be asked). */
export function pickRecordingFormat(isTypeSupported: ((type: string) => boolean) | undefined): RecordingFormat | null {
  if (!isTypeSupported) return null;
  for (const format of RECORDING_FORMATS) {
    try {
      if (isTypeSupported(format.mime)) return format;
    } catch {
      // A browser that throws for a type is treated as not supporting it.
    }
  }
  return null;
}

/**
 * What a finished recorder actually produced, from its own `mimeType` (which may carry parameters, such as
 * `audio/webm;codecs=opus`). Null when it is empty or not one of the types the API accepts, so a take is never given
 * a label that is not true.
 */
export function formatOfRecorded(mimeType: string | undefined | null): RecordingFormat | null {
  const base = (mimeType ?? '').split(';')[0]!.trim().toLowerCase();
  return RECORDING_FORMATS.find((format) => format.mime === base) ?? null;
}

export function recordingFileName(format: RecordingFormat, now: number): string {
  return `voice-recording-${now}.${format.extension}`;
}
