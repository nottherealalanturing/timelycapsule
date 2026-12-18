/** HEIC and AVIF: EXIF and XMP are "items", found through the item table and edited where they lie. */
import { ascii, type Edits, fail, u16be, u32be } from './bytes';
import { type Box, boxes, metaChildren } from './boxes';
import { sanitizeExif } from './exif';
import { sanitizeVideo } from './video';
import { sanitizeXmp } from './xmp';

function number(b: Uint8Array, at: number, size: number): number {
  if (size === 0) return 0;
  if (size === 4) return u32be(b, at);
  if (size === 8) return u32be(b, at) * 0x1_0000_0000 + u32be(b, at + 4);
  return fail('unsupported item field size');
}

interface Location {
  method: number;
  extents: [number, number][];
}

function locations(b: Uint8Array, iloc: Box): Map<number, Location> {
  const version = b[iloc.data]!;
  if (version > 2) fail('unsupported item locations');
  let at = iloc.data + 4;
  const [offsetSize, lengthSize] = [b[at]! >> 4, b[at]! & 15];
  const [baseSize, indexSize] = [b[at + 1]! >> 4, version ? b[at + 1]! & 15 : 0];
  at += 2;
  const count = version < 2 ? u16be(b, at) : u32be(b, at);
  at += version < 2 ? 2 : 4;
  const out = new Map<number, Location>();
  for (let i = 0; i < count; i++) {
    const id = version < 2 ? u16be(b, at) : u32be(b, at);
    at += version < 2 ? 2 : 4;
    let method = 0;
    if (version) {
      method = u16be(b, at) & 15;
      at += 2;
    }
    at += 2; // data reference index
    const base = number(b, at, baseSize);
    at += baseSize;
    const extentCount = u16be(b, at);
    at += 2;
    const extents: [number, number][] = [];
    for (let e = 0; e < extentCount; e++) {
      at += indexSize;
      const offset = number(b, at, offsetSize);
      at += offsetSize;
      extents.push([base + offset, number(b, at, lengthSize)]);
      at += lengthSize;
    }
    out.set(id, { method, extents });
    if (at > iloc.end) fail('broken item locations');
  }
  return out;
}

export function sanitizeHeif(edits: Edits): void {
  const b = edits.source;
  const top = boxes(b, 0, b.length);
  const meta = top.find((x) => x.type === 'meta');
  if (!meta) fail('picture without an item table');
  const parts = metaChildren(b, meta);
  const iinf = parts.find((x) => x.type === 'iinf');
  const iloc = parts.find((x) => x.type === 'iloc');
  const idat = parts.find((x) => x.type === 'idat');
  if (!iinf || !iloc) fail('picture without an item table');
  const where = locations(b, iloc);

  for (const infe of boxes(b, iinf.data + (b[iinf.data] ? 8 : 6), iinf.end)) {
    const version = b[infe.data]!;
    if (infe.type !== 'infe' || version < 2) continue;
    let at = infe.data + 4;
    const id = version === 2 ? u16be(b, at) : u32be(b, at);
    at += (version === 2 ? 2 : 4) + 2;
    const type = ascii(b, at, 4);
    if (type !== 'Exif' && type !== 'mime') continue;
    const location = where.get(id);
    if (!location) continue;
    if (location.extents.length !== 1 || location.method > 1) fail('metadata stored in pieces');
    const [offset, length] = location.extents[0]!;
    const start = offset + (location.method === 1 ? (idat?.data ?? fail('missing item data')) : 0);
    const end = start + length;
    if (end > b.length || length === 0) fail('metadata outside the file');
    // Exif items begin with the distance from here to the TIFF header.
    if (type === 'Exif') sanitizeExif(edits, start + 4 + u32be(b, start), end);
    else sanitizeXmp(edits, start, end);
  }
  // Burst and animated files carry a video index alongside the pictures.
  if (top.some((x) => x.type === 'moov')) sanitizeVideo(edits, 0, b.length);
}
