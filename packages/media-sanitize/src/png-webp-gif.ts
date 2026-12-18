import { ascii, Edits, fail, fromText, startsWith, u32be, u32le } from './bytes';
import { sanitizeExif } from './exif';
import { sanitizeXmp } from './xmp';

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const zeroTail = (b: Uint8Array, from: number) => b.subarray(from).every((v) => v === 0);

/** Rewrites one PNG chunk's type and data, with a matching checksum. */
function chunk(edits: Edits, at: number, type: string, data: Uint8Array): void {
  const block = new Uint8Array(4 + data.length + 4);
  block.set(fromText(type));
  block.set(data, 4);
  new DataView(block.buffer).setUint32(4 + data.length, crc32(block.subarray(0, 4 + data.length)));
  edits.write(at + 4, block);
}

/** A private ancillary type: every decoder skips it. */
const EMPTIED = 'paDg';

export function sanitizePng(edits: Edits): void {
  const b = edits.source;
  let at = 8;
  while (at < b.length) {
    const length = u32be(b, at);
    const type = ascii(b, at + 4, 4);
    const data = at + 8;
    const end = data + length + 4;
    if (end > b.length) fail('broken PNG chunk');
    if (type === 'IEND') {
      if (!zeroTail(b, end)) fail('unknown data after the picture');
      return;
    }
    if (type === 'eXIf') {
      // Edit a copy of the chunk, then write it back with its new checksum.
      const copy = b.slice(data, data + length);
      const inner = new Edits(copy);
      sanitizeExif(inner, 0, copy.length);
      if (inner.changed) {
        inner.apply();
        chunk(edits, at, type, copy);
      }
    } else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      const copy = b.slice(data, data + length);
      const keywordEnd = copy.indexOf(0);
      // Uncompressed XMP keeps its harmless properties; every other text block is emptied.
      if (type === 'iTXt' && startsWith(copy, 0, 'XML:com.adobe.xmp\0') && copy[keywordEnd + 1] === 0) {
        // keyword\0, compression flag and method, language\0, translated keyword\0, then the XML.
        const language = copy.indexOf(0, keywordEnd + 3);
        const text = copy.indexOf(0, language + 1) + 1;
        if (language < 0 || text <= 0) fail('broken PNG text');
        const inner = new Edits(copy);
        sanitizeXmp(inner, text, copy.length);
        if (inner.changed) {
          inner.apply();
          chunk(edits, at, type, copy);
        }
      } else chunk(edits, at, EMPTIED, new Uint8Array(length));
    }
    at = end;
  }
  fail('PNG without an end');
}

export function sanitizeWebp(edits: Edits): void {
  const b = edits.source;
  const end = 8 + u32le(b, 4);
  if (end > b.length || !zeroTail(b, end)) fail('broken WebP');
  let at = 12;
  while (at < end) {
    const type = ascii(b, at, 4);
    const length = u32le(b, at + 4);
    const data = at + 8;
    if (data + length > end) fail('broken WebP chunk');
    if (type === 'EXIF') sanitizeExif(edits, startsWith(b, data, 'Exif\0') ? data + 6 : data, data + length);
    else if (type === 'XMP ') sanitizeXmp(edits, data, data + length);
    at = data + length + (length & 1);
  }
}

export function sanitizeGif(edits: Edits): void {
  const b = edits.source;
  const table = (flags: number) => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
  const skipBlocks = (at: number, each?: (from: number, length: number) => void): number => {
    for (;;) {
      if (at >= b.length) fail('broken GIF');
      const length = b[at]!;
      if (length === 0) return at + 1;
      each?.(at + 1, length);
      at += 1 + length;
    }
  };
  let at = 13 + table(b[10]!);
  for (;;) {
    const kind = b[at];
    if (kind === 0x3b) {
      if (!zeroTail(b, at + 1)) fail('unknown data after the picture');
      return;
    }
    if (kind === 0x2c) at = skipBlocks(at + 10 + table(b[at + 9]!) + 1);
    else if (kind === 0x21 && b[at + 1] === 0xfe) {
      at = skipBlocks(at + 2, (from, length) => edits.write(from, new Uint8Array(length).fill(0x20)));
    } else if (kind === 0x21 && b[at + 1] === 0xff && startsWith(b, at + 3, 'XMP DataXMP')) {
      const next = skipBlocks(at + 2);
      // Written two ways. Adobe puts the XML in raw, closed by 0x01, 0xFF down to 0x00 and the terminator; Apple
      // splits it into ordinary blocks.
      const raw = next - 258;
      if (raw >= at + 14 && b[raw] === 0x01 && b[raw + 1] === 0xff && b[raw + 2] === 0xfe) sanitizeXmp(edits, at + 14, raw);
      else {
        const pieces: [number, number][] = [];
        skipBlocks(at + 14, (from, length) => pieces.push([from, length]));
        const joined = new Uint8Array(pieces.reduce((n, [, length]) => n + length, 0));
        let filled = 0;
        for (const [from, length] of pieces) {
          joined.set(b.subarray(from, from + length), filled);
          filled += length;
        }
        const inner = new Edits(joined);
        sanitizeXmp(inner, 0, joined.length);
        inner.apply();
        let taken = 0;
        for (const [from, length] of pieces) {
          edits.write(from, joined.slice(taken, taken + length));
          taken += length;
        }
      }
      at = next;
    } else if (kind === 0x21) at = skipBlocks(at + 2);
    else fail('broken GIF');
  }
}
