/**
 * MP4 and QuickTime. Location and device atoms become free space, and timed metadata tracks (where a phone or action
 * camera logs position over time) are removed with their samples. Pictures and sound are not touched.
 */
import { ascii, type Edits, fail, u32be } from './bytes';
import { type Box, boxes, free, metaChildren } from './boxes';
import { sanitizeXmp } from './xmp';

const XMP_UUID = [0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac];
/** Tracks that are part of what the viewer sees and hears. Everything else is data about the recording. */
const MEDIA_HANDLERS = new Set(['vide', 'soun', 'tmcd', 'text', 'sbtl', 'subt', 'clcp', 'auxv', 'pict']);
/** Keys that describe when it was made and how to play it. */
const KEEP_KEYS = new Set([
  'com.apple.quicktime.creationdate',
  'com.android.capture.fps',
  'com.apple.quicktime.full-frame-rate-playback-intent',
]);
const DATE = '©day';

const child = (list: Box[], type: string) => list.find((x) => x.type === type);

function uuid(edits: Edits, box: Box): void {
  const b = edits.source;
  if (XMP_UUID.every((v, i) => b[box.data + i] === v)) sanitizeXmp(edits, box.data + 16, box.end);
  else free(edits, box);
}

/** A metadata block: `keys` names the entries of `ilst` in QuickTime; iTunes-style entries name themselves. */
function meta(edits: Edits, box: Box): void {
  const b = edits.source;
  const inner = metaChildren(b, box);
  const keys = child(inner, 'keys');
  const names = keys ? boxes(b, keys.data + 8, keys.end).map((k) => ascii(b, k.data, k.end - k.data)) : null;
  for (const part of inner) {
    if (part.type === 'ilst') {
      for (const item of boxes(b, part.data, part.end)) {
        const index = u32be(b, item.at + 4);
        const keep = names ? KEEP_KEYS.has(names[index - 1] ?? '') : item.type === DATE;
        if (!keep) free(edits, item);
      }
    } else if (part.type === 'xml ' || part.type === 'uuid' || part.type === 'ID32') free(edits, part);
  }
}

function userData(edits: Edits, box: Box): void {
  for (const part of boxes(edits.source, box.data, box.end)) {
    if (part.type === 'meta') meta(edits, part);
    else if (part.type === 'uuid') uuid(edits, part);
    else if (part.type !== DATE && part.type !== 'date' && part.type !== 'free') free(edits, part);
  }
}

/** The byte ranges of a track's samples, from its sample table. */
function sampleRanges(b: Uint8Array, stbl: Box): [number, number][] {
  const table = boxes(b, stbl.data, stbl.end);
  const sizes = child(table, 'stsz');
  const map = child(table, 'stsc');
  const offsets = child(table, 'stco') ?? child(table, 'co64');
  if (!sizes || !map || !offsets) fail('metadata track without a sample table');
  const fixed = u32be(b, sizes.data + 4);
  const count = u32be(b, sizes.data + 8);
  const chunks = u32be(b, offsets.data + 4);
  const runs = u32be(b, map.data + 4);
  const wide = offsets.type === 'co64';
  if (count > b.length || chunks > b.length || runs > b.length) fail('implausible sample table');
  const ranges: [number, number][] = [];
  let sample = 0;
  for (let run = 0; run < runs; run++) {
    const at = map.data + 8 + run * 12;
    const first = u32be(b, at);
    const perChunk = u32be(b, at + 4);
    const last = run + 1 < runs ? u32be(b, at + 12) - 1 : chunks;
    for (let chunk = first; chunk <= last && sample < count; chunk++) {
      const entry = offsets.data + 8 + (chunk - 1) * (wide ? 8 : 4);
      const start = wide ? u32be(b, entry) * 0x1_0000_0000 + u32be(b, entry + 4) : u32be(b, entry);
      let length = 0;
      for (let i = 0; i < perChunk && sample < count; i++, sample++) length += fixed || u32be(b, sizes.data + 12 + sample * 4);
      ranges.push([start, length]);
    }
  }
  return ranges;
}

/** `base` is where this file starts: non-zero for the video inside a motion photo. */
function track(edits: Edits, trak: Box, base: number, fragmented: boolean): void {
  const b = edits.source;
  const parts = boxes(b, trak.data, trak.end);
  const mdia = child(parts, 'mdia');
  const media = mdia ? boxes(b, mdia.data, mdia.end) : [];
  const hdlr = child(media, 'hdlr');
  if (!hdlr) fail('track without a handler');
  if (!MEDIA_HANDLERS.has(ascii(b, hdlr.data + 8, 4))) {
    if (fragmented) fail('metadata track in a fragmented video');
    const minf = child(media, 'minf');
    const stbl = minf && child(boxes(b, minf.data, minf.end), 'stbl');
    if (!stbl) fail('metadata track without a sample table');
    for (const [start, length] of sampleRanges(b, stbl)) edits.zero(base + start, length);
    free(edits, trak);
    return;
  }
  nested(edits, parts, 0);
}

/** `udta` and `meta` may sit at any level of a track. */
function nested(edits: Edits, parts: Box[], depth: number): void {
  for (const part of parts) {
    if (part.type === 'udta') userData(edits, part);
    else if (part.type === 'meta') meta(edits, part);
    else if ((part.type === 'mdia' || part.type === 'minf') && depth < 3) nested(edits, boxes(edits.source, part.data, part.end), depth + 1);
  }
}

/** True when the file has a picture track, whatever it was declared as. */
export function hasVideoTrack(b: Uint8Array): boolean {
  const moov = child(boxes(b, 0, b.length), 'moov');
  if (!moov) return false;
  return boxes(b, moov.data, moov.end).some((trak) => {
    if (trak.type !== 'trak') return false;
    const mdia = child(boxes(b, trak.data, trak.end), 'mdia');
    const hdlr = mdia && child(boxes(b, mdia.data, mdia.end), 'hdlr');
    return !!hdlr && ascii(b, hdlr.data + 8, 4) === 'vide';
  });
}

export function sanitizeVideo(edits: Edits, from: number, to: number): void {
  const b = edits.source;
  edits.videoAt = from;
  const top = boxes(b, from, to);
  const moov = child(top, 'moov');
  if (!moov) fail('video without an index');
  const fragmented = top.some((x) => x.type === 'moof');
  for (const box of top) {
    if (box.type === 'meta') meta(edits, box);
    else if (box.type === 'udta') userData(edits, box);
    else if (box.type === 'uuid') uuid(edits, box);
  }
  for (const box of boxes(b, moov.data, moov.end)) {
    if (box.type === 'cmov') fail('compressed video index');
    else if (box.type === 'trak') track(edits, box, from, fragmented);
    else if (box.type === 'udta') userData(edits, box);
    else if (box.type === 'meta') meta(edits, box);
    else if (box.type === 'uuid') uuid(edits, box);
  }
}
