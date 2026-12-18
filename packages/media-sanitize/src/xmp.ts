/**
 * XMP is XML inside another container. Only the location and device properties are overwritten with spaces; the rest,
 * including the HDR gain-map description and the directory of embedded images, is left byte for byte.
 */
import { type Edits, fail, fromText } from './bytes';

const PREFIXED = [
  'tiff:Make', 'tiff:Model', 'tiff:Software', 'tiff:Artist', 'tiff:HostComputer', 'tiff:Copyright',
  'xmp:CreatorTool', 'xmpMM:History', 'xmpMM:DocumentID', 'xmpMM:InstanceID', 'xmpMM:OriginalDocumentID',
  'xmpMM:DerivedFrom', 'photoshop:History', 'photoshop:City', 'photoshop:State', 'photoshop:Country',
  'dc:creator', 'dc:rights', 'Iptc4xmpCore:Location', 'Iptc4xmpCore:CountryCode', 'Iptc4xmpCore:CreatorContactInfo',
  'Iptc4xmpExt:LocationShown', 'Iptc4xmpExt:LocationCreated',
  'aux:SerialNumber', 'aux:LensSerialNumber', 'aux:Lens', 'aux:LensInfo', 'aux:LensID', 'aux:OwnerName',
  'exifEX:BodySerialNumber', 'exifEX:LensSerialNumber', 'exifEX:LensMake', 'exifEX:LensModel',
  'exifEX:CameraOwnerName', 'exif:ImageUniqueID', 'exif:MakerNote', 'exif:UserComment',
];
/** Location under any namespace (exif, drone-dji, Google's EarthPos and so on). */
const NAME = `(?:${PREFIXED.join('|')}|[\\w-]+:(?:GPS\\w*|Gps\\w*|\\w*Latitude|\\w*Longitude|\\w*Altitude\\w*))`;

const ATTRIBUTE = new RegExp(`(\\s)(${NAME}\\s*=\\s*(?:"[^"]*"|'[^']*'))`, 'g');
const ELEMENT = new RegExp(`<(${NAME})(?:\\s[^<>]*?)?(?:/>|>[\\s\\S]*?</\\1\\s*>)`, 'g');

export function sanitizeXmp(edits: Edits, start: number, end: number): void {
  const bytes = edits.source.subarray(start, end);
  // One character per byte, so positions in the text are positions in the file.
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x2000) text += String.fromCharCode(...bytes.subarray(i, i + 0x2000));
  // UTF-16 XMP is legal and rare; it cannot be matched here, so say so rather than pass it through.
  if (/<\0|\0</.test(text)) fail('XMP in an unreadable encoding');
  const blank = (s: string) => ' '.repeat(s.length);
  const cleaned = text.replace(ELEMENT, blank).replace(ATTRIBUTE, (_m, space: string, attribute: string) => space + blank(attribute));
  if (cleaned !== text) edits.write(start, fromText(cleaned));
}
