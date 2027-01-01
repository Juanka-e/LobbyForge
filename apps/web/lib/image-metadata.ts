/**
 * What a photo says about its owner stays out of chat: GPS position, camera,
 * edit history, comments and the previews and clips phones append to a
 * picture. The picture itself is not re-encoded.
 *
 *  - JPEG: APP1 (EXIF, XMP), APP13 (IPTC), comments and every other
 *    application segment go, except JFIF, the colour profile and Adobe's
 *    colour transform. A turned photo keeps its orientation, in an EXIF block
 *    that holds nothing else. What follows the end of the image goes too
 *    (a phone's second picture has its own EXIF).
 *  - PNG: text, time and EXIF chunks, and what follows the end.
 *  - WebP: EXIF and XMP chunks.
 *  - GIF: kept as it is; it has no place cameras write to.
 *
 * Lenient like a browser: a picture cut short is cut where it stops making
 * sense. Call it on bytes that passed `checkImageBytes`.
 */
import type { ImageFormat } from '@/lib/image-validation';

export interface CleanImage {
  bytes: Buffer;
  /** The picture is shown turned a quarter: its width and height swap. */
  sideways: boolean;
}

export function stripImageMetadata(bytes: Buffer, format: ImageFormat): CleanImage {
  if (format === 'jpeg') return cleanJpeg(bytes);
  if (format === 'png') return { bytes: cleanPng(bytes), sideways: false };
  if (format === 'webp') return { bytes: cleanWebp(bytes), sideways: false };
  return { bytes, sideways: false };
}

const EXIF_HEADER = Buffer.from('Exif\0\0', 'latin1');

/** EXIF orientation (1–8) of an APP1 payload; 1 when it says nothing usable. */
function exifOrientation(payload: Buffer): number {
  if (payload.length < 14 || !payload.subarray(0, 6).equals(EXIF_HEADER)) return 1;
  const tiff = payload.subarray(6);
  const order = tiff.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return 1;
  const u16 = (at: number) => (order === 'II' ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const ifd = order === 'II' ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (ifd + 2 > tiff.length) return 1;
  const count = u16(ifd);
  for (let i = 0; i < count; i += 1) {
    const at = ifd + 2 + i * 12;
    if (at + 12 > tiff.length) return 1;
    if (u16(at) !== 0x0112) continue;
    const value = u16(at + 8);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

/** An APP1 segment that holds the orientation and nothing else. */
function orientationSegment(orientation: number): Buffer {
  const segment = Buffer.alloc(36);
  segment.writeUInt16BE(0xffe1, 0);
  segment.writeUInt16BE(34, 2);
  EXIF_HEADER.copy(segment, 4);
  segment.write('MM', 10, 'latin1');
  segment.writeUInt16BE(42, 12);
  segment.writeUInt32BE(8, 14); // the first directory follows the header
  segment.writeUInt16BE(1, 18); // one entry
  segment.writeUInt16BE(0x0112, 20);
  segment.writeUInt16BE(3, 22); // SHORT
  segment.writeUInt32BE(1, 24);
  segment.writeUInt16BE(orientation, 28);
  return segment;
}

function keepsJpegSegment(marker: number, payload: Buffer): boolean {
  if (marker === 0xfe) return false; // comment
  if (marker < 0xe0 || marker > 0xef) return true; // tables, frame and scan headers
  const name = payload.toString('latin1', 0, 12);
  if (marker === 0xe0) return name.startsWith('JFIF\0');
  if (marker === 0xe2) return name.startsWith('ICC_PROFILE\0');
  return marker === 0xee && name.startsWith('Adobe');
}

function cleanJpeg(buf: Buffer): CleanImage {
  const parts: Buffer[] = [];
  let orientation = 1;
  let at = 2;
  while (at + 4 <= buf.length && buf[at] === 0xff) {
    const marker = buf[at + 1]!;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xd9) break;
    const length = buf.readUInt16BE(at + 2);
    const end = at + 2 + length;
    if (length < 2 || end > buf.length) break;
    const payload = buf.subarray(at + 4, end);
    if (marker === 0xe1 && orientation === 1) orientation = exifOrientation(payload);
    if (keepsJpegSegment(marker, payload)) parts.push(buf.subarray(at, end));
    at = end;
    if (marker !== 0xda) continue;
    // Compressed data runs to the next real marker: FF00 is a literal FF,
    // FFD0–FFD7 are restart marks inside it.
    const start = at;
    while (at < buf.length) {
      const next = buf.indexOf(0xff, at);
      if (next < 0 || next + 1 >= buf.length) {
        at = buf.length;
        break;
      }
      const code = buf[next + 1]!;
      if (code === 0x00 || (code >= 0xd0 && code <= 0xd7)) {
        at = next + 2;
      } else if (code === 0xff) {
        at = next + 1;
      } else {
        at = next;
        break;
      }
    }
    parts.push(buf.subarray(start, at));
  }
  // JFIF, when there is one, has to come first.
  const jfif = parts[0]?.[1] === 0xe0 ? parts.shift() : undefined;
  return {
    bytes: Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      ...(jfif ? [jfif] : []),
      ...(orientation === 1 ? [] : [orientationSegment(orientation)]),
      ...parts,
      Buffer.from([0xff, 0xd9]),
    ]),
    sideways: orientation >= 5,
  };
}

const PNG_DROPPED = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

function cleanPng(buf: Buffer): Buffer {
  const parts: Buffer[] = [buf.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= buf.length) {
    const end = at + 12 + buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    if (end > buf.length || !/^[A-Za-z]{4}$/.test(type)) break;
    if (!PNG_DROPPED.has(type)) parts.push(buf.subarray(at, end));
    at = end;
    if (type === 'IEND') break;
  }
  return Buffer.concat(parts);
}

function cleanWebp(buf: Buffer): Buffer {
  const parts: Buffer[] = [];
  let at = 12;
  while (at + 8 <= buf.length) {
    const size = buf.readUInt32LE(at + 4);
    if (at + 8 + size > buf.length) break;
    const type = buf.toString('latin1', at, at + 4);
    // Chunks are padded to an even length; the last pad byte may be missing.
    const chunk = Buffer.alloc(8 + size + (size % 2));
    buf.copy(chunk, 0, at, at + 8 + size);
    if (type === 'VP8X' && size > 0) chunk[8] = chunk[8]! & ~0x0c; // "has EXIF", "has XMP"
    if (type !== 'EXIF' && type !== 'XMP ') parts.push(chunk);
    at += 8 + size + (size % 2);
  }
  const body = Buffer.concat(parts);
  const head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  return Buffer.concat([head, body]);
}
