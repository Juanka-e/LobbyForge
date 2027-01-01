/**
 * Making the user's chosen accent readable on whichever theme is active.
 *
 * The accent is a PREFERENCE, not a theme token: `AppearanceRuntime`
 * writes it as an inline custom property on `<html>`, which beats any
 * `.lf-theme-*` rule. So a light theme cannot simply declare its own
 * accent — the preference would win, and the default ice blue (#8FB8FF)
 * sits at roughly 1.9:1 on white, failing WCAG AA badly for the ~500
 * places that use the accent as INK (`text-primary`, borders, tints).
 *
 * Instead the preference is honoured and adapted: the same hue, darkened
 * only as far as it must be to read on a light page, and paired with a
 * foreground picked from its luminance so a button fill always carries
 * legible text.
 */

export type ResolvedTheme = 'dark' | 'dim' | 'light';

export interface DerivedAccent {
  /** The accent to use as ink and as a fill. */
  accent: string;
  /** Foreground for text sitting ON the accent. */
  onAccent: string;
}

/** WCAG AA for normal text. */
const TARGET_CONTRAST = 4.5;
const WHITE: Rgb = [255, 255, 255];
/**
 * The darkest surface the accent is used as ink on in the light theme
 * (`--lf-surface-container`): readable here is readable on white too.
 */
const LIGHT_SURFACE: Rgb = [230, 234, 242];

type Rgb = [number, number, number];

export function parseHex(value: string): Rgb | null {
  const hex = value.trim().replace(/^#/, '');
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((c) => c + c)
          .join('')
      : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function toHex([r, g, b]: Rgb): string {
  const part = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** WCAG relative luminance. */
export function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const first = luminance(a);
  const second = luminance(b);
  const [hi, lo] = first > second ? [first, second] : [second, first];
  return (hi + 0.05) / (lo + 0.05);
}

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === rn ? ((gn - bn) / d + 6) % 6 : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [h, s, l];
}

function fromHsl([h, s, l]: [number, number, number]): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = (
    [
      [c, x, 0],
      [x, c, 0],
      [0, c, x],
      [0, x, c],
      [x, 0, c],
      [c, 0, x],
    ] as Rgb[]
  )[Math.floor(h) % 6]!;
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/**
 * Lower the lightness in small steps until the colour reads against
 * `against`, keeping hue and saturation: scaling the channels instead
 * turned the ice blue into a grey that looked disabled on white. Saturation
 * is capped a little so a pastel does not come out neon.
 */
function darkenUntilReadable(rgb: Rgb, against: Rgb): Rgb {
  if (contrastRatio(rgb, against) >= TARGET_CONTRAST) return rgb;
  const [h, s, start] = toHsl(rgb);
  for (let l = start; l > 0; l -= 0.01) {
    const current = fromHsl([h, Math.min(s, 0.78), l]);
    if (contrastRatio(current, against) >= TARGET_CONTRAST) return current;
  }
  return [0, 0, 0];
}

/**
 * The foreground for text on this accent: whichever of near-black or
 * white reads better. Near-black rather than pure black to match the
 * palette's `on-primary`.
 */
function foregroundFor(rgb: Rgb): string {
  const dark: Rgb = [7, 16, 30];
  return contrastRatio(rgb, dark) >= contrastRatio(rgb, WHITE) ? '#07101e' : '#ffffff';
}

/**
 * Adapt a preferred accent to a theme. Dark themes take it unchanged —
 * a light accent is exactly right on a near-black page, and users pick
 * their accent while looking at one.
 */
export function deriveAccent(preferred: string, theme: ResolvedTheme): DerivedAccent {
  const rgb = parseHex(preferred);
  if (!rgb) return { accent: preferred, onAccent: '#07101e' };
  if (theme !== 'light') {
    return { accent: toHex(rgb), onAccent: foregroundFor(rgb) };
  }
  const readable = darkenUntilReadable(rgb, LIGHT_SURFACE);
  return { accent: toHex(readable), onAccent: foregroundFor(readable) };
}
