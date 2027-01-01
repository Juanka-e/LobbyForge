import { describe, expect, it } from 'vitest';
import { attachmentFilename } from '@/lib/chat-attachments';
import { ATTACHMENT_LIMITS, checkImageBytes } from '@/lib/image-validation';
import { normalizeReactionEmoji } from '@/lib/reaction-emoji';

describe('attachmentFilename', () => {
  const name = (raw: string | null, format: 'png' | 'jpeg' = 'png') => attachmentFilename(raw === null ? null : encodeURIComponent(raw), format);

  it('keeps a plain name, in any script', () => {
    expect(name('tatil fotoğrafı.png')).toBe('tatil fotoğrafı.png');
    expect(name('写真.JPG', 'jpeg')).toBe('写真.JPG');
  });

  it('drops paths, control and text-reordering characters, and leading dots', () => {
    expect(name('../../etc/passwd')).toBe('passwd.png');
    expect(name('C:\\Users\\me\\a.png')).toBe('a.png');
    expect(name('a\r\nb\u0000\u202Egnp.exe')).toBe('abgnp.exe.png');
    expect(name('.htaccess')).toBe('htaccess.png');
    expect(name('"<b>".png')).toBe('__b__.png');
  });

  it('ends in an extension that is true', () => {
    expect(name('page.html')).toBe('page.html.png');
    expect(name('photo.jpg')).toBe('photo.jpg.png');
    expect(name('', 'jpeg')).toBe('image.jpg');
    expect(name('.png')).toBe('png.png');
    expect(name(null)).toBe('image.png');
    expect(attachmentFilename('100%.png', 'png')).toBe('100%.png');
  });

  it('is at most 200 characters, extension included', () => {
    expect(Array.from(name(`${'ş'.repeat(500)}.png`))).toHaveLength(200);
    expect(name(`${'x'.repeat(500)}.png`)).toMatch(/x\.png$/);
  });
});

describe('checkImageBytes', () => {
  const gif = (w: number, h: number) =>
    Buffer.concat([
      Buffer.from('GIF89a', 'ascii'),
      Buffer.from([w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0]),
      Buffer.from([0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0, 2, 2, 0x44, 1, 0, 0x3b]),
    ]);

  it('says what it is from the content alone', () => {
    expect(checkImageBytes(gif(1, 1), ATTACHMENT_LIMITS)).toMatchObject({ ok: true, format: 'gif', width: 1, height: 1 });
    expect(checkImageBytes(gif(1, 1), ATTACHMENT_LIMITS, 'png')).toMatchObject({ ok: false, reason: 'content' });
    expect(checkImageBytes(Buffer.from('<svg/>'), ATTACHMENT_LIMITS)).toMatchObject({ ok: false, reason: 'content' });
  });

  it('bounds the pixels a browser has to decode, not only the sides', () => {
    expect(checkImageBytes(gif(8000, 6000), ATTACHMENT_LIMITS).ok).toBe(true);
    expect(checkImageBytes(gif(9000, 9000), ATTACHMENT_LIMITS)).toMatchObject({ ok: false, reason: 'dimensions' });
    expect(checkImageBytes(gif(20_000, 10), ATTACHMENT_LIMITS)).toMatchObject({ ok: false, reason: 'dimensions' });
  });
});

describe('normalizeReactionEmoji', () => {
  it.each(['👍', '👍🏽', '🇹🇷', '👨‍👩‍👧‍👦', '1️⃣', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '❤️', '🏳️‍🌈', '🫠'])('takes %s', (emoji) => {
    expect(normalizeReactionEmoji(emoji)).toBe(emoji);
    expect(normalizeReactionEmoji(encodeURIComponent(emoji))).toBe(emoji);
  });

  it('adds the emoji selector a keyboard left out', () => {
    expect(normalizeReactionEmoji('❤')).toBe('❤️');
    expect(normalizeReactionEmoji('©')).toBe('©️');
  });

  it.each(['', ' ', 'a', '1', '#', '👍👍', '👍 ', '🇹', '\u200D', '\uFE0F', '%zz', '👍'.repeat(50)])('refuses %j', (text) => {
    expect(normalizeReactionEmoji(text)).toBeNull();
  });
});

describe('the picker’s emoji', () => {
  it('are all accepted as reactions, unchanged', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('lib/chat/emoji-data.ts', 'utf8');
    const emoji = [...source.matchAll(/^([^|\s]+)\|/gm)].map((match) => match[1]!);
    expect(emoji.length).toBeGreaterThan(100);
    expect(emoji.filter((one) => normalizeReactionEmoji(one) !== one)).toEqual([]);
  });
});
