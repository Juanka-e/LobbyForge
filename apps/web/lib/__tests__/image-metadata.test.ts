import { describe, expect, it } from 'vitest';
import { checkImageBytes, ATTACHMENT_LIMITS } from '../image-validation';
import type { ImageFormat } from '../image-validation';
import { stripImageMetadata } from '../image-metadata';

const SECRET = 'GPS 41.0082N 28.9784E';

function segment(marker: number, payload: Buffer | string): Buffer {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'latin1');
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

function exif(orientation: number, order: 'II' | 'MM'): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write(order, 0, 'latin1');
  const u16 = (v: number, at: number) => (order === 'II' ? tiff.writeUInt16LE(v, at) : tiff.writeUInt16BE(v, at));
  const u32 = (v: number, at: number) => (order === 'II' ? tiff.writeUInt32LE(v, at) : tiff.writeUInt32BE(v, at));
  u16(42, 2);
  u32(8, 4);
  u16(1, 8);
  u16(0x0112, 10);
  u16(3, 12);
  u32(1, 14);
  u16(orientation, 18);
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from(SECRET)]);
}

const SOF = segment(0xc0, Buffer.from([8, 0x01, 0xe0, 0x02, 0x80, 1, 1, 0x11, 0])); // 640×480
const SCAN = Buffer.concat([segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4])]);
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const JFIF = segment(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\0\0');
const ICC = segment(0xe2, 'ICC_PROFILE\0\x01\x01profile');

describe('JPEG', () => {
  it.each(['II', 'MM'] as const)('drops everything but the picture, its colours and its orientation (%s)', (order) => {
    const photo = Buffer.concat([
      SOI, JFIF, segment(0xe1, exif(6, order)), segment(0xe1, `http://ns.adobe.com/xap/1.0/\0${SECRET}`), ICC,
      segment(0xe2, `MPF\0${SECRET}`), segment(0xed, `Photoshop 3.0\0${SECRET}`), segment(0xfe, SECRET), SOF, SCAN, EOI,
      SOI, segment(0xe1, exif(1, order)), EOI, Buffer.from(SECRET),
    ]);
    const clean = stripImageMetadata(photo, 'jpeg')!;
    expect(clean.sideways).toBe(true);
    expect(clean.bytes.includes(SECRET)).toBe(false);
    const turned = clean.bytes.subarray(SOI.length + JFIF.length, SOI.length + JFIF.length + 36);
    expect(Buffer.concat([SOI, JFIF, turned, ICC, SOF, SCAN, EOI]).equals(clean.bytes)).toBe(true);
    expect(checkImageBytes(clean.bytes, ATTACHMENT_LIMITS)).toMatchObject({ ok: true, width: 640, height: 480 });
    // Its own output reads back the same: the orientation survived.
    expect(stripImageMetadata(clean.bytes, 'jpeg')).toEqual(clean);
  });

  it('leaves a picture without metadata byte for byte', () => {
    const plain = Buffer.concat([SOI, JFIF, SOF, SCAN, EOI]);
    expect(stripImageMetadata(plain, 'jpeg')).toEqual({ bytes: plain, sideways: false });
  });

  it('drops metadata between the scans of a progressive picture', () => {
    const clean = stripImageMetadata(Buffer.concat([SOI, SOF, SCAN, segment(0xfe, SECRET), SCAN, EOI]), 'jpeg')!;
    expect(clean.bytes.equals(Buffer.concat([SOI, SOF, SCAN, SCAN, EOI]))).toBe(true);
  });

  it.each([0, 1, 5, 9, 12, 20])('survives broken EXIF cut at byte %i', (length) => {
    const broken = Buffer.concat([SOI, segment(0xe1, exif(6, 'II').subarray(0, length)), SOF, SCAN, EOI]);
    expect(stripImageMetadata(broken, 'jpeg')).toEqual({ bytes: Buffer.concat([SOI, SOF, SCAN, EOI]), sideways: false });
  });
});

it('PNG: drops text, time and EXIF, and what follows the end', () => {
  const chunk = (type: string, data: string) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(Buffer.byteLength(data, 'latin1'), 0);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, Buffer.from(data, 'latin1'), Buffer.alloc(4)]);
  };
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const kept = [chunk('IHDR', 'x'.repeat(13)), chunk('acTL', '12345678'), chunk('IDAT', 'data'), chunk('IEND', '')];
  const dirty = [sig, kept[0]!, chunk('tEXt', SECRET), chunk('eXIf', SECRET), kept[1]!, chunk('iTXt', SECRET), kept[2]!, chunk('tIME', SECRET), kept[3]!, Buffer.from(SECRET)];
  expect(stripImageMetadata(Buffer.concat(dirty), 'png')!.bytes.equals(Buffer.concat([sig, ...kept]))).toBe(true);
});

it('WebP: drops EXIF and XMP, and says so in the header', () => {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'latin1');
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
  };
  const file = (...chunks: Buffer[]) => {
    const body = Buffer.concat(chunks);
    const head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1');
    head.writeUInt32LE(body.length + 4, 4);
    return Buffer.concat([head, body]);
  };
  const header = (flags: number) => chunk('VP8X', Buffer.from([flags, 0, 0, 0, 9, 0, 0, 9, 0, 0]));
  const picture = chunk('VP8 ', Buffer.from([1, 2, 3]));
  const dirty = file(header(0x10 | 0x0c), picture, chunk('EXIF', Buffer.from(SECRET)), chunk('XMP ', Buffer.from(SECRET)));
  expect(stripImageMetadata(dirty, 'webp')!.bytes.equals(file(header(0x10), picture))).toBe(true);
});

describe('a file built to keep the server busy', () => {
  const fill = (head: Buffer, part: Buffer) => {
    const file = Buffer.alloc(8 * 1024 * 1024);
    head.copy(file);
    file.fill(part, head.length);
    return file;
  };
  it.each<[string, ImageFormat, Buffer]>([
    ['millions of empty JPEG segments', 'jpeg', fill(Buffer.concat([SOI, SOF]), Buffer.from([0xff, 0xdb, 0, 2]))],
    ['millions of empty PNG chunks', 'png', fill(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('\0\0\0\0abcd\0\0\0\0', 'latin1'))],
    ['millions of empty WebP chunks', 'webp', fill(Buffer.from('RIFF\0\0\0\0WEBP', 'latin1'), Buffer.from('abcd\0\0\0\0', 'latin1'))],
  ])('refuses %s', (_name, format, file) => {
    expect(stripImageMetadata(file, format)).toBeNull();
  });

  it('reads compressed data made of literal FFs', () => {
    const file = Buffer.concat([SOI, SOF, SCAN, Buffer.alloc(4 * 1024 * 1024, Buffer.from([0xff, 0x00])), EOI]);
    expect(stripImageMetadata(file, 'jpeg')!.bytes.equals(file)).toBe(true);
  });
});
