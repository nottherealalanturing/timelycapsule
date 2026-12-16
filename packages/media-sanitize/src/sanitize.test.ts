/**
 * The fixtures in ../test-fixtures were written by Apple's own image and video encoders (and cwebp), with made-up
 * details: FAKEMAKE, FAKEMODEL, FAKEOWNER and so on, and a location in London.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Edits } from './bytes';
import { sanitizeExif } from './exif';
import { sanitizeMedia } from './index';
import { crc32 } from './png-webp-gif';

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../test-fixtures/${name}`, import.meta.url)));
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const DEVICE = /FAKE(?!-)[A-Z]+|FAKE-CONTENT-ID/g;
const LOCATION = /\+51\.5007|GPSLatitude|GPSLongitude/g;

const FILES: [string, string][] = [
  ['photo.jpg', 'image/jpeg'],
  ['photo.heic', 'image/heic'],
  ['photo.png', 'image/png'],
  ['photo.webp', 'image/webp'],
  ['photo.gif', 'image/gif'],
  ['video.mov', 'video/quicktime'],
  ['video.mp4', 'video/mp4'],
];

const b = (...parts: (string | number[] | Uint8Array)[]) =>
  new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(typeof p === 'string' ? Buffer.from(p, 'latin1') : p))));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type: string, ...body: (string | number[] | Uint8Array)[]) => {
  const inner = b(...body);
  return b(be32(inner.length + 8), type, inner);
};
/** The GPS block of an EXIF directory: tag 0x8825 present in IFD0. */
function exifTags(tiff: Uint8Array): number[] {
  const little = tiff[0] === 0x49;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const ifd = view.getUint32(4, little);
  const tags: number[] = [];
  for (let i = 0; i < view.getUint16(ifd, little); i++) tags.push(view.getUint16(ifd + 2 + i * 12, little));
  return tags;
}
const jpegTiff = (bytes: Uint8Array) => bytes.slice(latin1(bytes).indexOf('Exif\0\0') + 6);
const jpegScan = (bytes: Uint8Array) => bytes.slice(latin1(bytes).indexOf('\xff\xda'));

describe.each(FILES)('%s', (name, mime) => {
  const before = fixture(name);
  const after = fixture(name);
  const result = sanitizeMedia(after, mime);

  it('is cleaned in place, without changing length', () => {
    expect(result).toEqual({ status: 'cleaned', changed: true });
    expect(after.length).toBe(before.length);
  });

  it('carries no location or device details afterwards', () => {
    expect(latin1(after).match(DEVICE)).toBeNull();
    expect(latin1(after).match(LOCATION)).toBeNull();
  });

  it('is stable when cleaned again', () => {
    expect(sanitizeMedia(after.slice(), mime)).toEqual({ status: 'cleaned', changed: false });
  });
});

describe('what is kept', () => {
  it('JPEG: every byte of picture data, the colour profile, orientation and capture date', () => {
    const before = fixture('photo.jpg');
    const after = fixture('photo.jpg');
    expect(jpegTiff(before).length).toBeGreaterThan(0);
    expect(exifTags(jpegTiff(before))).toContain(0x8825);
    sanitizeMedia(after, 'image/jpeg');
    expect(jpegScan(after)).toEqual(jpegScan(before));
    expect(latin1(after)).toContain('ICC_PROFILE');
    expect(latin1(after)).toContain('2020:01:02 03:04:05');
    const tags = exifTags(jpegTiff(after));
    expect(tags).toContain(0x0112);
    expect(tags).not.toContain(0x8825);
    expect(tags).not.toContain(0x010f);
    // The two Apple HDR numbers live in the maker note, which must survive.
    expect(latin1(after)).toContain('Apple iOS');
  });

  it('PNG: picture chunks, with every checksum still right', () => {
    const before = fixture('photo.png');
    const after = fixture('photo.png');
    sanitizeMedia(after, 'image/png');
    const view = new DataView(after.buffer);
    for (let at = 8; at < after.length; ) {
      const length = view.getUint32(at);
      expect(view.getUint32(at + 8 + length)).toBe(crc32(after.subarray(at + 4, at + 8 + length)));
      if (latin1(after.subarray(at + 4, at + 8)) === 'IDAT') expect(after.slice(at, at + 12 + length)).toEqual(before.slice(at, at + 12 + length));
      at += 12 + length;
    }
  });

  it.each([['video.mov', 'video/quicktime'], ['video.mp4', 'video/mp4']])('%s: the pictures, the rotation and the creation date', (name, mime) => {
    const before = fixture(name);
    const after = fixture(name);
    sanitizeMedia(after, mime);
    const [text, was] = [latin1(after), latin1(before)];
    // tkhd holds the rotation matrix; mvhd the creation time.
    for (const type of ['mvhd', 'tkhd', 'avcC', 'stco', 'stsz']) {
      const at = was.indexOf(type) - 4;
      const size = new DataView(before.buffer).getUint32(at);
      expect(after.slice(at, at + size)).toEqual(before.slice(at, at + size));
    }
    if (name === 'video.mov') {
      expect(text).toContain('2020-01-02T03:04:05');
      expect(was).toContain('mebx');
      expect(text).not.toContain('mebx'); // the timed location track is gone, samples and all
    }
  });
});

describe('files that are not cleaned', () => {
  it.each([
    ['a PDF', b('%PDF-1.7 FAKEOWNER'), 'application/pdf', 'other'],
    ['a ZIP', b('PK\x03\x04FAKEOWNER'), 'application/zip', 'other'],
    ['an MP3', b('ID3\x03FAKEOWNER'), 'audio/mpeg', 'audio'],
    ['an M4A', box('ftyp', 'M4A ', be32(0)), 'audio/mp4', 'audio'],
    ['a WebM voice note', b([0x1a, 0x45, 0xdf, 0xa3], 'FAKEOWNER'), 'audio/webm', 'audio'],
  ])('leaves %s alone and says so', (_name, bytes, mime, reason) => {
    const copy = bytes.slice();
    expect(sanitizeMedia(copy, mime)).toEqual({ status: 'not_processed', reason });
    expect(copy).toEqual(bytes);
  });

  it.each([
    ['TIFF', fixture('photo.tiff'), 'image/tiff'],
    ['WebM video', b([0x1a, 0x45, 0xdf, 0xa3], 'FAKEOWNER'), 'video/webm'],
    ['a picture of an unknown kind', b('BM0000000000'), 'image/bmp'],
    ['a truncated JPEG', fixture('photo.jpg').slice(0, 600), 'image/jpeg'],
    ['a truncated video', fixture('video.mov').slice(0, 900), 'video/quicktime'],
    ['a truncated HEIC', fixture('photo.heic').slice(0, 700), 'image/heic'],
    ['a JPEG with unknown data after it', b(fixture('photo.jpg'), 'SEFT-trailer'), 'image/jpeg'],
  ])('asks about %s and leaves it exactly as it was', (_name, bytes, mime) => {
    const copy = bytes.slice();
    expect(sanitizeMedia(copy, mime).status).toBe('unsupported');
    expect(copy).toEqual(bytes);
  });

  it('decides by content, not by the declared type', () => {
    const bytes = fixture('photo.jpg');
    expect(sanitizeMedia(bytes, 'application/pdf').status).toBe('cleaned');
    expect(latin1(bytes).match(DEVICE)).toBeNull();
  });

  it('never throws on damaged input', () => {
    for (const [name, mime] of FILES) {
      const whole = fixture(name);
      for (let i = 0; i < 400; i++) {
        const damaged = whole.slice();
        // Deterministic damage: a few bytes changed at positions spread over the file.
        for (let j = 0; j <= i % 4; j++) damaged[(i * 131 + j * 977) % damaged.length] = (i * 37 + j * 101) % 256;
        const copy = damaged.slice();
        const { status } = sanitizeMedia(copy, mime);
        expect(copy.length).toBe(damaged.length);
        if (status !== 'cleaned') expect(copy).toEqual(damaged);
      }
    }
  });
});

describe('shapes the fixtures do not cover', () => {
  it('cleans the second picture and the motion video that follow a JPEG', () => {
    const still = fixture('photo.jpg');
    const bytes = b(still, [0, 0], still, fixture('video.mp4'));
    expect(sanitizeMedia(bytes, 'image/jpeg')).toEqual({ status: 'cleaned', changed: true });
    expect(latin1(bytes).match(DEVICE)).toBeNull();
    expect(latin1(bytes)).not.toContain('loci\0\0\0\0\x15');
  });

  it('removes location and device properties from XMP, keeping the HDR gain map description', () => {
    const xmp =
      '<x:xmpmeta><rdf:Description xmlns:hdrgm="h" hdrgm:Version="1.0" exif:GPSLatitude="51,30N" tiff:Model="FAKEMODEL" ' +
      'tiff:Orientation="6" xmp:CreateDate="2020-01-02"><aux:SerialNumber>FAKESERIAL</aux:SerialNumber>' +
      '<drone-dji:GpsLongitude>-0.12</drone-dji:GpsLongitude><Item:Length>123</Item:Length></rdf:Description></x:xmpmeta>';
    const body = b('http://ns.adobe.com/xap/1.0/\0', xmp);
    const bytes = b([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255], body, [0xff, 0xd9]);
    expect(sanitizeMedia(bytes, 'image/jpeg').status).toBe('cleaned');
    const text = latin1(bytes);
    expect(text).not.toMatch(/FAKE|51,30N|-0\.12|GPS|Gps/);
    for (const kept of ['hdrgm:Version="1.0"', 'tiff:Orientation="6"', 'xmp:CreateDate="2020-01-02"', '<Item:Length>123</Item:Length>']) {
      expect(text).toContain(kept);
    }
  });

  it('removes the location an Android camera writes into a video', () => {
    const hdlr = box('hdlr', be32(0), be32(0), 'vide', be32(0), be32(0), be32(0));
    const bytes = b(
      box('ftyp', 'isom', be32(0)),
      box('mdat', 'PICTURES'),
      box('moov', box('trak', box('mdia', hdlr)), box('udta', box('\xa9xyz', [0, 18, 0x15, 0xc7], '+51.5007-000.1246/'))),
    );
    expect(sanitizeMedia(bytes, 'video/mp4')).toEqual({ status: 'cleaned', changed: true });
    expect(latin1(bytes)).not.toContain('+51.5007');
    expect(latin1(bytes)).toContain('PICTURES');
  });

  it('handles big-endian EXIF', () => {
    // IFD0 with Make (inline) and Orientation.
    const tiff = b('MM\0*', be32(8), [0, 2], [1, 0x0f, 0, 2], be32(4), 'ABC\0', [1, 0x12, 0, 3], be32(1), [0, 6, 0, 0], be32(0));
    const edits = new Edits(tiff);
    sanitizeExif(edits, 0, tiff.length);
    edits.apply();
    expect(exifTags(tiff)).toEqual([0x0112]);
    expect(latin1(tiff)).not.toContain('ABC');
  });

  const hdlr = box('hdlr', be32(0), be32(0), 'vide', be32(0), be32(0), be32(0));
  const xyz = box('\xa9xyz', [0, 18, 0x15, 0xc7], '+51.5007-000.1246/');
  const video = (...inMoov: Uint8Array[]) => b(box('ftyp', 'isom', be32(0)), box('mdat', 'PICTURES'), box('moov', ...inMoov));

  it.each([
    ['inside mdia', video(box('trak', box('mdia', hdlr, box('udta', xyz))))],
    ['inside minf', video(box('trak', box('mdia', hdlr, box('minf', box('udta', xyz)))))],
  ])('removes a location %s', (_where, bytes) => {
    expect(sanitizeMedia(bytes, 'video/mp4')).toEqual({ status: 'cleaned', changed: true });
    expect(latin1(bytes)).not.toContain('+51.5007');
  });

  it('does not call a video clean when location sits somewhere it does not understand', () => {
    for (const bytes of [
      video(box('trak', box('mdia', hdlr)), box('ilst', xyz)),
      video(box('trak', box('mdia', hdlr)), box('abcd', '+51.5007-000.1246/'), box('udta', xyz)),
    ]) {
      const copy = bytes.slice();
      expect(sanitizeMedia(copy, 'video/mp4').status).toBe('unsupported');
      expect(copy).toEqual(bytes);
    }
  });

  it('cleans a video that was declared as audio', () => {
    const bytes = video(box('trak', box('mdia', hdlr)), box('udta', xyz));
    expect(sanitizeMedia(bytes, 'audio/mp4')).toEqual({ status: 'cleaned', changed: true });
    expect(latin1(bytes)).not.toContain('+51.5007');
  });

  const segment = (...body: (string | number[] | Uint8Array)[]) => {
    const inner = b(...body);
    return b([0xff, 0xe1, (inner.length + 2) >> 8, (inner.length + 2) & 255], inner);
  };
  const piece = (offset: number, data: string) => segment('http://ns.adobe.com/xmp/extension/\0', 'A'.repeat(32), be32(100), be32(offset), data);

  it('removes a property split across two pieces of extended XMP, in either order', () => {
    const [first, second] = [piece(0, '<d><exif:GPSLati'), piece(16, 'tude>51,30N</exif:GPSLatitude></d>')];
    for (const pieces of [b(first, second), b(second, first)]) {
      const bytes = b([0xff, 0xd8], pieces, [0xff, 0xd9]);
      expect(sanitizeMedia(bytes, 'image/jpeg')).toEqual({ status: 'cleaned', changed: true });
      expect(latin1(bytes)).not.toMatch(/51,30N|GPSLati|tude>/);
    }
  });

  it('does not call a picture clean when location is left in a block it does not read', () => {
    const still = fixture('photo.png');
    const extra = b('exif:GPSLatitude="51,30N"');
    const chunk = b(be32(extra.length), 'abCd', extra, be32(0));
    const bytes = b(still.subarray(0, 33), chunk, still.subarray(33));
    const copy = bytes.slice();
    expect(sanitizeMedia(copy, 'image/png').status).toBe('unsupported');
    expect(copy).toEqual(bytes);
  });
});

