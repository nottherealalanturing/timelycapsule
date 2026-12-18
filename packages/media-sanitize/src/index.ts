/**
 * Removes location and device details from a photo or video before it is encrypted, without re-encoding it.
 * Capture date, orientation, colour profile, HDR data and every picture and sound sample are left as they were, and the
 * file stays exactly the same length.
 */
import { ascii, Edits, startsWith, u32be, Unreadable } from './bytes';
import { sanitizeHeif } from './heif';
import { sanitizeJpeg } from './jpeg';
import { sanitizeGif, sanitizePng, sanitizeWebp } from './png-webp-gif';
import { hasLocationResidue } from './residue';
import { hasVideoTrack, sanitizeVideo } from './video';

export type SanitizeResult =
  /**
   * A photo or video in a structure this package reads: the location and device details it knows about have been
   * removed from the bytes passed in. Details kept in places it does not recognise cannot be ruled out.
   */
  | { status: 'cleaned'; changed: boolean }
  /** A document, archive or audio file: deliberately left alone, and the sender should be told. */
  | { status: 'not_processed'; reason: 'audio' | 'other' }
  /** A photo or video that cannot be processed safely. Nothing was changed; the sender chooses. */
  | { status: 'unsupported'; detail: string };

/** Shown beside every attach control. */
export const ATTACHMENT_METADATA_NOTICE =
  'Location and device details are removed from photos and videos where they are stored in the usual places. Documents, archives and audio files are sent as they are, including anything stored inside them.';

/** Shown when a photo or video cannot be processed. */
export const UNSUPPORTED_TITLE = 'Location details can’t be removed';
export const unsupportedMessage = (name: string): string =>
  `“${name}” is in a form that can’t be cleaned safely. It may contain where it was taken and which device took it, and the recipient would be able to see that.`;

type Format = 'jpeg' | 'png' | 'gif' | 'webp' | 'heif' | 'video' | 'audio' | 'unhandled-media' | 'other';

const HEIF_BRANDS = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'avif', 'avis'];

/** A video offered as audio is still a video. One that cannot be read is left as audio: untouched and said to be. */
function declaredAudioIsVideo(b: Uint8Array): boolean {
  try {
    return hasVideoTrack(b);
  } catch (err) {
    if (err instanceof Unreadable) return false;
    throw err;
  }
}

/** By content first: a name or declared type can be wrong. */
function detect(b: Uint8Array, mime: string): Format {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (startsWith(b, 0, '\x89PNG\r\n\x1a\n')) return 'png';
  if (startsWith(b, 0, 'GIF87a') || startsWith(b, 0, 'GIF89a')) return 'gif';
  if (startsWith(b, 0, 'RIFF') && startsWith(b, 8, 'WEBP')) return 'webp';
  if (startsWith(b, 4, 'ftyp')) {
    const brands = [ascii(b, 8, 4)];
    const size = Math.min(u32be(b, 0), b.length, 256);
    for (let at = 16; at + 4 <= size; at += 4) brands.push(ascii(b, at, 4));
    if (HEIF_BRANDS.includes(brands[0]!)) return 'heif';
    if (brands[0]!.startsWith('M4A') || mime.startsWith('audio/')) return declaredAudioIsVideo(b) ? 'video' : 'audio';
    return brands.some((x) => HEIF_BRANDS.includes(x)) && mime.startsWith('image/') ? 'heif' : 'video';
  }
  if (mime.startsWith('audio/')) return 'audio';
  // QuickTime may open without a file-type box.
  if (b.length >= 8 && ['moov', 'mdat', 'wide'].includes(ascii(b, 4, 4))) return 'video';
  if (mime.startsWith('image/') || mime.startsWith('video/')) return 'unhandled-media';
  // TIFF and camera raw, and WebM, by content.
  if (startsWith(b, 0, 'II*\0') || startsWith(b, 0, 'MM\0*') || startsWith(b, 0, '\x1a\x45\xdf\xa3')) return 'unhandled-media';
  return 'other';
}

/** Edits `bytes` in place. On any result other than `cleaned` they are exactly as they were. */
export function sanitizeMedia(bytes: Uint8Array, declaredMime: string): SanitizeResult {
  const mime = declaredMime.toLowerCase();
  let format: Format;
  try {
    format = detect(bytes, mime);
    if (format === 'audio') return { status: 'not_processed', reason: 'audio' };
    if (format === 'other') return { status: 'not_processed', reason: 'other' };
    if (format === 'unhandled-media') return { status: 'unsupported', detail: 'unhandled format' };
    const edits = new Edits(bytes);
    if (format === 'jpeg') sanitizeJpeg(edits);
    else if (format === 'png') sanitizePng(edits);
    else if (format === 'gif') sanitizeGif(edits);
    else if (format === 'webp') sanitizeWebp(edits);
    else if (format === 'heif') sanitizeHeif(edits);
    else sanitizeVideo(edits, 0, bytes.length);
    edits.apply();
    if (hasLocationResidue(bytes, edits.videoAt)) {
      edits.revert();
      return { status: 'unsupported', detail: 'location in an unrecognised place' };
    }
    return { status: 'cleaned', changed: edits.changed };
  } catch (err) {
    if (err instanceof Unreadable || err instanceof RangeError) return { status: 'unsupported', detail: err.message };
    throw err;
  }
}
