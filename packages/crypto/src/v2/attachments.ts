/**
 * A sealed v2 letter carries, inside its ciphertext, a sealed marker and the
 * ordered list of its attachments. A reader compares what it is served against
 * that list, so a removed, added, changed or reordered attachment shows.
 */
import { toBase64Url } from './bytes';
import { sha256 } from './hash';

export interface SealedAttachment {
  mediaId: string;
  length: number;
  /** base64url SHA-256 of the stored ciphertext. */
  sha256: string;
}
export interface SealedMarker {
  v: 2;
  sealed: true;
  attachments: SealedAttachment[];
}

const FIELD = 'tcSealed';

export const attachmentEntry = (mediaId: string, ciphertext: Uint8Array): SealedAttachment => ({
  mediaId,
  length: ciphertext.length,
  sha256: toBase64Url(sha256(ciphertext)),
});

export function withSealedMarker<T extends object>(letter: T, attachments: SealedAttachment[]): T {
  const marker: SealedMarker = { v: 2, sealed: true, attachments };
  return { ...letter, [FIELD]: marker };
}

export function readSealedMarker(letter: unknown): SealedMarker | null {
  const marker = (letter as { [FIELD]?: SealedMarker } | null)?.[FIELD];
  if (!marker || marker.v !== 2 || marker.sealed !== true || !Array.isArray(marker.attachments)) return null;
  const ok = marker.attachments.every(
    (a) => typeof a.mediaId === 'string' && Number.isSafeInteger(a.length) && typeof a.sha256 === 'string',
  );
  return ok ? marker : null;
}

export interface ServedAttachment {
  mediaId: string;
  /** True when the server says the stored file was removed under its retention rule. */
  released: boolean;
}
export interface AttachmentRow {
  mediaId: string;
  status: 'listed' | 'released' | 'missing';
  expected: SealedAttachment;
}
export interface AttachmentReport {
  /** In the sealed order, whatever order the server used. */
  rows: AttachmentRow[];
  problems: string[];
}

export function compareAttachments(marker: SealedMarker, served: ServedAttachment[]): AttachmentReport {
  const problems: string[] = [];
  const byId = new Map(served.map((s) => [s.mediaId, s]));
  if (byId.size !== served.length) problems.push('An attachment was listed twice.');
  const rows = marker.attachments.map((expected): AttachmentRow => {
    const found = byId.get(expected.mediaId);
    if (!found) {
      problems.push('An attachment that was sealed with this capsule is missing.');
      return { mediaId: expected.mediaId, status: 'missing', expected };
    }
    return { mediaId: expected.mediaId, status: found.released ? 'released' : 'listed', expected };
  });
  const sealedIds = new Set(marker.attachments.map((a) => a.mediaId));
  if (served.some((s) => !sealedIds.has(s.mediaId))) problems.push('An attachment appeared that was not sealed with this capsule.');
  const order = served.map((s) => s.mediaId).filter((id) => sealedIds.has(id));
  const expectedOrder = marker.attachments.map((a) => a.mediaId).filter((id) => byId.has(id));
  if (order.join() !== expectedOrder.join()) problems.push('The attachments arrived in a different order from the one sealed.');
  return { rows, problems };
}

/** For each downloaded file, before it is decrypted. */
export function matchesSealedBytes(expected: SealedAttachment, ciphertext: Uint8Array): boolean {
  return ciphertext.length === expected.length && toBase64Url(sha256(ciphertext)) === expected.sha256;
}
