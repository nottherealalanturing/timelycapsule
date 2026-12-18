/**
 * A last look, after cleaning, for location left somewhere this package does not understand. Finding any means the
 * file must not be reported as cleaned. It can only recognise location written as text or in known video atoms: it is
 * a safety net, not proof that nothing is left.
 */
import { startsWith } from './bytes';
import { boxes } from './boxes';

/** Long enough not to turn up by chance in compressed picture data. */
const PROPERTY_NAMES = ['GPSLatitude', 'GPSLongitude', 'GpsLatitude', 'GpsLongitude'];
/** Latitude and longitude as ISO 6709 text, which is how video files write them. */
const ISO6709 = /[+-]\d{2}\.\d{3,8}[+-]\d{3}\.\d{3,8}/;

function contains(b: Uint8Array, text: string): boolean {
  const first = text.charCodeAt(0);
  for (let at = b.indexOf(first); at >= 0; at = b.indexOf(first, at + 1)) if (startsWith(b, at, text)) return true;
  return false;
}

/** Everything in a video except the pictures and sound themselves. */
function videoIndexHasLocation(b: Uint8Array, from: number): boolean {
  return boxes(b, from, b.length).some((box) => {
    if (box.type === 'mdat') return false;
    const region = b.subarray(box.at, box.end);
    let text = '';
    for (let i = 0; i < region.length; i += 0x2000) text += String.fromCharCode(...region.subarray(i, i + 0x2000));
    return ISO6709.test(text) || text.includes('\u00a9xyz') || text.includes('loci');
  });
}

/** `videoAt` is where a video (the whole file, or a motion photo's) begins, if there is one. */
export function hasLocationResidue(b: Uint8Array, videoAt: number | null): boolean {
  return PROPERTY_NAMES.some((name) => contains(b, name)) || (videoAt !== null && videoIndexHasLocation(b, videoAt));
}
