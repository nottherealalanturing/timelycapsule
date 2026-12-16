/** JPEG, including the extra pictures (HDR gain map, depth) and motion-photo video that can follow the first one. */
import { Edits, fail, startsWith, u16be, u32be } from './bytes';
import { sanitizeExif } from './exif';
import { sanitizeVideo } from './video';
import { sanitizeXmp } from './xmp';

const XMP = 'http://ns.adobe.com/xap/1.0/\0';
const XMP_MORE = 'http://ns.adobe.com/xmp/extension/\0';

/**
 * Extended XMP is one document cut into pieces, so a property can straddle two of them: it is joined, cleaned and
 * written back piece by piece. Each piece is: identifier, 32-character GUID, total length, offset, data.
 */
function extendedXmp(edits: Edits, pieces: { from: number; to: number; offset: number }[]): void {
  if (!pieces.length) return;
  pieces.sort((a, b) => a.offset - b.offset);
  const joined = new Uint8Array(pieces.reduce((n, p) => n + p.to - p.from, 0));
  let filled = 0;
  for (const p of pieces) {
    joined.set(edits.source.subarray(p.from, p.to), filled);
    filled += p.to - p.from;
  }
  const inner = new Edits(joined);
  sanitizeXmp(inner, 0, joined.length);
  inner.apply();
  let taken = 0;
  for (const p of pieces) {
    edits.write(p.from, joined.slice(taken, taken + p.to - p.from));
    taken += p.to - p.from;
  }
}

/** One image from SOI to EOI. Returns where it ends. */
function image(edits: Edits, start: number, limit: number, depth: number): number {
  const b = edits.source;
  let at = start + 2;
  const more: { from: number; to: number; offset: number }[] = [];
  for (;;) {
    if (at + 2 > limit || b[at] !== 0xff) fail('broken JPEG');
    const marker = b[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) {
      extendedXmp(edits, more);
      return at + 2;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = u16be(b, at + 2);
    const data = at + 4;
    const end = at + 2 + length;
    if (length < 2 || end > limit) fail('broken JPEG segment');
    segment(edits, marker, data, end, depth);
    if (marker === 0xe1 && startsWith(b, data, XMP_MORE)) {
      const header = data + XMP_MORE.length;
      if (header + 40 > end) fail('broken extended XMP');
      more.push({ from: header + 40, to: end, offset: u32be(b, header + 36) });
    }
    at = end;
    if (marker === 0xda) {
      // Compressed data runs to the next marker that is not a stuffed byte or a restart.
      while (at + 1 < limit && !(b[at] === 0xff && b[at + 1] !== 0x00 && b[at + 1] !== 0xff && !(b[at + 1]! >= 0xd0 && b[at + 1]! <= 0xd7))) at++;
    }
  }
}

function segment(edits: Edits, marker: number, data: number, end: number, depth: number): void {
  const b = edits.source;
  const blank = (from: number) => edits.zero(from, end - from);
  if (marker === 0xe1) {
    if (startsWith(b, data, 'Exif\0')) {
      sanitizeExif(edits, data + 6, end, (from, to) => {
        if (depth < 2 && b[from] === 0xff && b[from + 1] === 0xd8) image(edits, from, to, depth + 1);
      });
    } else if (startsWith(b, data, XMP)) sanitizeXmp(edits, data + XMP.length, end);
    else if (!startsWith(b, data, XMP_MORE)) blank(data);
  } else if (marker === 0xed) {
    blank(startsWith(b, data, 'Photoshop 3.0\0') ? data + 14 : data);
  } else if (marker === 0xfe || (marker >= 0xe3 && marker <= 0xec) || marker === 0xef) {
    // Comments and vendor blocks. JFIF (E0), colour profile and picture index (E2) and Adobe colour (EE) stay.
    blank(data);
  }
}

export function sanitizeJpeg(edits: Edits): void {
  const b = edits.source;
  let at = image(edits, 0, b.length, 0);
  while (at < b.length) {
    // The video is looked for first: its size field begins with zeros, which would otherwise be skipped as padding.
    if (startsWith(b, at + 4, 'ftyp')) {
      sanitizeVideo(edits, at, b.length);
      return;
    }
    if (b[at] === 0x00) at += 1;
    else if (b[at] === 0xff && b[at + 1] === 0xd8) at = image(edits, at, b.length, 0);
    else fail('unknown data after the picture');
  }
}
