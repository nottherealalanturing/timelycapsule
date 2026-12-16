import { File } from 'expo-file-system';
import type { PickedMedia } from './media-source';

/**
 * A voice take is unencrypted audio in the app's cache. It is deleted when it is discarded or abandoned before being
 * accepted, and, once accepted, only after it has uploaded or the person removes it.
 */
export function deleteRecordingFile(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Best effort: a failed delete must never break recording or uploading.
  }
}

/** For an accepted take that has uploaded or been removed. Picked files are left alone. */
export function releaseRecording(media: PickedMedia): void {
  if (media.isRecording) deleteRecordingFile(media.uri);
}
