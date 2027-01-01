import { describe, expect, it } from 'vitest';
import { AVATAR_TONES, avatarTone } from '../avatar-tone';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('avatarTone', () => {
  it('gives one person one tone, always', () => {
    expect(avatarTone('dfebb577-7178-49ae-8735-6b1ce76c7e25')).toBe(avatarTone('dfebb577-7178-49ae-8735-6b1ce76c7e25'));
  });

  it('spreads people over the whole palette', () => {
    const used = new Set(Array.from({ length: 400 }, (_, i) => avatarTone(`user-${i}`)));
    expect(used.size).toBe(AVATAR_TONES.length);
  });

  it.each(AVATAR_TONES)('%s carries white text at 4.5:1', (tone) => {
    expect(1.05 / (luminance(tone) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});
