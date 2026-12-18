/** EXIF (a TIFF structure): location and device tags are removed, orientation, colour and dates stay. */
import { type Edits, fail, startsWith } from './bytes';

const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

/** IFD0 and the Exif IFD. Dates (0x0132, 0x9003, 0x9004, offsets) and orientation (0x0112) are not here. */
const REMOVE = new Set([
  0x010f, 0x0110, 0x0131, 0x013b, 0x013c, 0x8298, // make, model, software, artist, host computer, copyright
  0x02bc, 0x83bb, 0x8649, // XMP, IPTC and Photoshop blocks inside EXIF
  0x9286, 0x9c9b, 0x9c9c, 0x9c9d, 0x9c9e, 0x9c9f, // user and Windows comments and author
  0xa420, 0xa430, 0xa431, 0xa432, 0xa433, 0xa434, 0xa435, // unique id, owner, serials, lens
  0xc614, 0xc62f, // camera name and serial
]);
const EXIF_IFD = 0x8769;
const GPS_IFD = 0x8825;
const MAKER_NOTE = 0x927c;
/** Apple's maker note also carries the two numbers iPhone HDR photos are rendered with. */
const APPLE_HDR_TAGS = new Set([0x0021, 0x0030]);

interface Entry {
  at: number;
  tag: number;
  /** Where the value lives, and how long it is. */
  value: number;
  size: number;
  inline: boolean;
}

class Tiff {
  constructor(
    private readonly edits: Edits,
    private readonly start: number,
    private readonly end: number,
    private readonly little: boolean,
  ) {}

  u16(at: number): number {
    if (at < this.start || at + 2 > this.end) fail('EXIF out of range');
    const b = this.edits.source;
    return this.little ? b[at]! | (b[at + 1]! << 8) : (b[at]! << 8) | b[at + 1]!;
  }

  u32(at: number): number {
    const [a, c] = [this.u16(at), this.u16(at + 2)];
    return this.little ? a + c * 0x10000 : a * 0x10000 + c;
  }

  /** `base` is what value offsets count from: the TIFF header, or a maker note's own start. */
  entries(ifd: number, base: number): Entry[] {
    const count = this.u16(ifd);
    if (ifd + 2 + count * 12 > this.end) fail('EXIF directory out of range');
    const out: Entry[] = [];
    for (let i = 0; i < count; i++) {
      const at = ifd + 2 + i * 12;
      const unit = TYPE_SIZE[this.u16(at + 2)];
      if (!unit) fail('unknown EXIF type');
      const size = unit * this.u32(at + 4);
      const inline = size <= 4;
      const value = inline ? at + 8 : base + this.u32(at + 8);
      if (value < this.start || value + size > this.end) fail('EXIF value out of range');
      out.push({ at, tag: this.u16(at), value, size, inline });
    }
    return out;
  }

  /** Rewrites a directory without the dropped entries, and zeroes what they pointed at. */
  drop(ifd: number, entries: Entry[], dropped: Set<Entry>, hasNext: boolean): void {
    if (!dropped.size) return;
    const source = this.edits.source;
    const kept = entries.filter((e) => !dropped.has(e));
    for (const e of dropped) if (!e.inline) this.edits.zero(e.value, e.size);
    const tail = ifd + 2 + entries.length * 12;
    const next = hasNext && tail + 4 <= this.end ? 4 : 0;
    const block = new Uint8Array(2 + entries.length * 12 + next);
    block[this.little ? 0 : 1] = kept.length & 0xff;
    block[this.little ? 1 : 0] = kept.length >> 8;
    kept.forEach((e, i) => block.set(source.subarray(e.at, e.at + 12), 2 + i * 12));
    if (next) block.set(source.subarray(tail, tail + 4), 2 + kept.length * 12);
    this.edits.write(ifd, block);
  }
}

/** A GPS directory is emptied whole. */
function emptyGps(tiff: Tiff, ifd: number, base: number): void {
  const entries = tiff.entries(ifd, base);
  tiff.drop(ifd, entries, new Set(entries), false);
}

function makerNote(edits: Edits, note: Entry, end: number): void {
  const b = edits.source;
  // "Apple iOS\0\0\x01" then "MM" and an IFD whose offsets count from the start of the note.
  if (!startsWith(b, note.value, 'Apple iOS\0') || !startsWith(b, note.value + 12, 'MM')) {
    edits.zero(note.value, note.size);
    return;
  }
  const tiff = new Tiff(edits, note.value, Math.min(end, note.value + note.size), false);
  const entries = tiff.entries(note.value + 14, note.value);
  // Only the entry table is rewritten: this block has no reliable "next" field to move.
  tiff.drop(note.value + 14, entries, new Set(entries.filter((e) => !APPLE_HDR_TAGS.has(e.tag))), false);
}

/**
 * `start`..`end` is the TIFF block (from its "II"/"MM" header). `thumbnail` is called for an embedded JPEG, which
 * can carry metadata of its own.
 */
export function sanitizeExif(edits: Edits, start: number, end: number, thumbnail?: (from: number, to: number) => void): void {
  const b = edits.source;
  const little = startsWith(b, start, 'II');
  if (!little && !startsWith(b, start, 'MM')) fail('not EXIF');
  const tiff = new Tiff(edits, start, end, little);
  if (tiff.u16(start + 2) !== 42) fail('not EXIF');

  const seen = new Set<number>();
  const walk = (ifd: number, depth: number): void => {
    if (seen.has(ifd) || depth > 4) return;
    seen.add(ifd);
    const entries = tiff.entries(ifd, start);
    const dropped = new Set<Entry>();
    for (const e of entries) {
      if (e.tag === GPS_IFD) {
        emptyGps(tiff, start + tiff.u32(e.value), start);
        dropped.add(e);
      } else if (e.tag === EXIF_IFD) walk(start + tiff.u32(e.value), depth + 1);
      else if (e.tag === MAKER_NOTE) makerNote(edits, e, end);
      else if (REMOVE.has(e.tag)) dropped.add(e);
    }

    const tail = ifd + 2 + entries.length * 12;
    const next = depth === 0 && tail + 4 <= end ? tiff.u32(tail) : 0;
    const from = entries.find((e) => e.tag === 0x0201);
    const length = entries.find((e) => e.tag === 0x0202);
    if (from && length && thumbnail) {
      const a = start + tiff.u32(from.value);
      const z = a + tiff.u32(length.value);
      if (z <= end && z > a) thumbnail(a, z);
    }
    // Only the top-level chain has a meaningful pointer to move; elsewhere the zeroed tail reads as "none".
    tiff.drop(ifd, entries, dropped, depth === 0);
    if (next) walk(start + next, depth + 1);
  };
  walk(start + tiff.u32(start + 4), 0);
}
