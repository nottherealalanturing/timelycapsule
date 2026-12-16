/** The box structure shared by MP4, MOV and HEIC. */
import { ascii, type Edits, fail, fromText, u32be } from './bytes';

export interface Box {
  type: string;
  at: number;
  data: number;
  end: number;
}

export function boxes(b: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = [];
  let at = from;
  while (at < to) {
    // Padding, or QuickTime's four-byte terminator.
    if (to - at < 8 || u32be(b, at) === 0) {
      if (b.subarray(at, to).every((v) => v === 0)) break;
    }
    let size = u32be(b, at);
    let header = 8;
    if (size === 1) {
      size = u32be(b, at + 8) * 0x1_0000_0000 + u32be(b, at + 12);
      header = 16;
    } else if (size === 0) size = to - at;
    if (size < header || at + size > to) fail('broken box');
    out.push({ type: ascii(b, at + 4, 4), at, data: at + header, end: at + size });
    at += size;
  }
  return out;
}

/** Turns a box into free space of the same size. */
export function free(edits: Edits, box: Box): void {
  edits.write(box.at + 4, fromText('free'));
  edits.zero(box.data, box.end - box.data);
}

/** `meta` has four bytes of version and flags in MP4 and HEIC, and none in QuickTime. */
export const metaChildren = (b: Uint8Array, meta: Box): Box[] =>
  boxes(b, ascii(b, meta.data + 4, 4) === 'hdlr' ? meta.data : meta.data + 4, meta.end);
