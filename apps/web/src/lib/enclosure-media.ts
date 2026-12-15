import { openAttachment, type OpenedLetter } from '@tc/crypto/v2';

/**
 * Fetches an enclosure's ciphertext and opens it against the letter it belongs to: if that letter is sealed, a
 * file it does not name, or whose bytes differ, is not opened. The bytes are opened on this device.
 */
export async function openEnclosure(url: string, opened: OpenedLetter, mediaId: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not fetch enclosure: ${res.status} ${res.statusText}`);
  return openAttachment(opened, mediaId, new Uint8Array(await res.arrayBuffer()));
}

/** A size, stated the way every other figure in the product is. */
export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * What kind of thing this is, in the product's words rather than a MIME type.
 *
 * `07 §XII` wants an icon never to appear without a label at a consequential
 * moment, and an enclosure inside a sealed letter is exactly that.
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

/** The engraved mark for a kind — single weight, unfilled (`07 §XII`). */
export function enclosureGlyph(kind: string): string {
  switch (kind) {
    case 'audio':
    case 'voice':
      return '♪';
    case 'video':
      return '▤';
    case 'document':
      return '▥';
    case 'archive':
      return '▦';
    default:
      return '▣';
  }
}
