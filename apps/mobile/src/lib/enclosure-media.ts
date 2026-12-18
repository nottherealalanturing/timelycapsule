import { decryptBytes } from '@tc/crypto';

/**
 * PHASE-5.3's own read-side media boundary — mirrors `apps/web/src/lib/
 * enclosure-media.ts` exactly (`decryptEnclosure`, `formatBytes`,
 * `enclosureNoun`): same fetch, same `iv(12)‖ciphertext` slice, same
 * `decryptBytes` call, same noun set. No new cryptography — this composes
 * `@tc/crypto`'s existing `decryptBytes`, already proven against real
 * web-sealed media (E1.4.7's own audit confirmed the wire format matches
 * byte-for-byte).
 */
export async function decryptEnclosure(url: string, capsuleKey: Uint8Array): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not fetch enclosure: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return decryptBytes(capsuleKey, bytes.slice(0, 12), bytes.slice(12));
}

export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * What kind of thing this is, in words — matches web's own `enclosureNoun`
 * full six-way set exactly, deliberately not reusing `review.tsx`'s own
 * narrower three-way `enclosureKindWord` (Audio/Video/File), which was
 * scoped to the creation-side Review screen's own simpler needs, not this
 * one's. `07-EXPERIENCE-BIBLE.md` §XII: an icon never appears without a
 * label at a consequential moment, and every enclosure inside a sealed
 * letter is exactly that.
 */
export function enclosureNoun(kind: string): string {
  switch (kind) {
    case 'image':
      return 'Photograph';
    case 'video':
      return 'Video';
    case 'audio':
    case 'voice':
      return 'Voice recording';
    case 'document':
      return 'Document';
    case 'archive':
      return 'Archive';
    default:
      return 'Enclosure';
  }
}

/**
 * The container formats iOS's media stack (AVFoundation, which both
 * expo-audio and expo-video use there) cannot play. The server accepts
 * `audio/webm`, `video/webm` and `audio/ogg` because the web composer
 * records in them, so a capsule written on the web can carry a file an iPhone
 * cannot play. Android's ExoPlayer plays both, so nothing is blocked there.
 *
 * Returns the format's name when this device cannot play it, otherwise null.
 * Only audio and video are considered: images and documents never go through
 * a player. The MIME type is trusted first; the file extension is a fallback
 * for an enclosure with no recorded MIME type.
 */
export function unplayableFormat(
  kind: string,
  mime: string | null,
  originalName: string | null,
  platformOs: string,
): 'WebM' | 'Ogg' | null {
  if (platformOs !== 'ios') return null;
  if (kind !== 'audio' && kind !== 'voice' && kind !== 'video') return null;
  const type = (mime ?? '').split(';')[0]!.trim().toLowerCase();
  if (type === 'audio/webm' || type === 'video/webm') return 'WebM';
  if (type === 'audio/ogg' || type === 'video/ogg' || type === 'application/ogg') return 'Ogg';
  // A generic type says nothing about the format, so the file name is the better evidence.
  if (type && type !== 'application/octet-stream') return null;
  const ext = /\.([a-zA-Z0-9]+)$/.exec(originalName ?? '')?.[1]?.toLowerCase();
  if (ext === 'webm') return 'WebM';
  if (ext === 'ogg' || ext === 'oga' || ext === 'ogv' || ext === 'opus') return 'Ogg';
  return null;
}

/**
 * The container a decrypted file actually is, from its first bytes. The web composer labels every voice note
 * `audio/webm` whatever the browser really produced (Safari records MP4/AAC, Firefox records Ogg), so the label alone
 * can say "WebM" about a file an iPhone plays perfectly well. Only called on bytes already decrypted on this device.
 */
export function sniffContainer(bytes: Uint8Array): 'mp4' | 'webm' | 'ogg' | null {
  if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'mp4'; // "ftyp"
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm'; // EBML
  if (bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return 'ogg'; // "OggS"
  return null;
}
