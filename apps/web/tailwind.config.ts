import type { Config } from 'tailwindcss';
import forms from '@tailwindcss/forms';
import containerQueries from '@tailwindcss/container-queries';

/**
 * Calm Future design system tokens, sourced from
 * design_stitch/lobbyforge_calm_future_design_system/DESIGN.md and the
 * code.html references under design_stitch/. The landing and lobby
 * pages assume these names — do not rename without grepping first.
 *
 * The M3 token names (primary-container, on-primary, etc.) match the
 * generated code.html palettes so static design references translate
 * 1:1 to Tailwind classes. `primary` and `primary-container` are
 * intentionally the same ice blue (#8FB8FF) because the landing CTA
 * uses `bg-primary-container` against a `#07101E` text token; the M3
 * primary container maps to "on-primary" text contrast in the M3 spec.
 */
/**
 * A colour token backed by a theme CSS variable.
 *
 * design pass: the palette below was written as literal hex, and
 * `globals.css` re-pointed the SOLID utility classes at the theme
 * variables with `!important`. Opacity variants compile to a different
 * class (`bg-surface-dim/80` → `.bg-surface-dim\/80`), so they escaped
 * that override and stayed on the dark-only hex — which is why the
 * channel header rendered as a near-black strip with unreadable text on
 * the light theme. Returning a function lets Tailwind build BOTH the
 * solid and the alpha form from the variable, so every variant follows
 * the active theme.
 */
const themed =
  (variable: string, fallback: string) =>
  ({ opacityValue }: { opacityValue?: string }) =>
    opacityValue === undefined
      ? `var(${variable}, ${fallback})`
      : `color-mix(in srgb, var(${variable}, ${fallback}) calc(${opacityValue} * 100%), transparent)`;

const config: Config = {
  darkMode: 'class',
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './src/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
    '../../packages/ui/src/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        background: themed('--lf-background', '#171b26'),
        'bg-soft': themed('--lf-surface-dim', '#11141d'),
        // "On-air" signal — the live-activities accent promoted to a named
        // token. Used sparingly: speaking states, live indicators. Themed:
        // the pale amber that reads on dark is ~1.8:1 on the light theme.
        ember: themed('--lf-ember', '#E7B86A'),
        'on-ember': themed('--lf-on-ember', '#2A1B00'),
        surface: themed('--lf-surface', '#11141d'),
        'surface-raised': themed('--lf-surface-raised', '#1f2431'),
        'surface-floating': themed('--lf-surface-raised', '#1f2431'),
        'surface-container-lowest': themed('--lf-surface-container', '#222837'),
        'surface-container-low': themed('--lf-surface-container', '#222837'),
        'surface-container': themed('--lf-surface-container', '#222837'),
        'surface-container-high': themed('--lf-surface-container-high', '#2d3447'),
        'surface-container-highest': themed('--lf-surface-container-high', '#2d3447'),
        'surface-variant': themed('--lf-surface-container-high', '#2d3447'),
        'surface-dim': themed('--lf-surface-dim', '#11141d'),
        'surface-bright': '#36393f',
        'on-surface': themed('--lf-text-primary', '#f1f4fa'),
        'on-surface-variant': themed('--lf-text-secondary', '#b9c1d0'),
        'on-background': themed('--lf-text-primary', '#f1f4fa'),
        'inverse-surface': '#e0e2ea',
        'inverse-on-surface': '#2d3036',
        outline: themed('--lf-text-muted', '#8e98ac'),
        'outline-variant': themed('--lf-border-strong', '#3c4459'),
        'surface-tint': '#a9c7ff',
        primary: themed('--lf-user-accent', '#8FB8FF'),
        'primary-container': themed('--lf-user-accent', '#8FB8FF'),
        'on-primary': themed('--lf-on-accent', '#003063'),
        'on-primary-container': themed('--lf-on-accent-container', '#144787'),
        'inverse-primary': '#325e9f',
        'primary-fixed': '#d6e3ff',
        'primary-fixed-dim': '#a9c7ff',
        'on-primary-fixed': '#001b3d',
        'on-primary-fixed-variant': '#124686',
        secondary: '#bcc7da',
        'on-secondary': '#26313f',
        // The circle behind an initial when there is no photo (roster,
        // chat, DMs, member list), under `text-text-primary` — so it
        // follows the theme too: dark ink on a fixed dark circle read 1.9:1.
        'secondary-container': themed('--lf-secondary-container', '#3d4757'),
        'on-secondary-container': '#abb6c8',
        'secondary-fixed': '#d8e3f6',
        'secondary-fixed-dim': '#bcc7da',
        'on-secondary-fixed': '#111c2a',
        'on-secondary-fixed-variant': '#3d4757',
        tertiary: '#fccb7b',
        'on-tertiary': '#432c00',
        'tertiary-container': '#deb063',
        'on-tertiary-container': '#614200',
        'tertiary-fixed': '#ffdeac',
        'tertiary-fixed-dim': '#efbf70',
        'on-tertiary-fixed': '#281900',
        'on-tertiary-fixed-variant': '#5f4100',
        error: themed('--lf-danger', '#E98282'),
        'on-error': '#690005',
        'error-container': '#93000a',
        'on-error-container': '#ffdad6',
        'border-subtle': themed('--lf-border-subtle', '#272d3d'),
        'border-strong': themed('--lf-border-strong', '#3c4459'),
        'text-primary': themed('--lf-text-primary', '#f1f4fa'),
        'text-secondary': themed('--lf-text-secondary', '#b9c1d0'),
        'text-muted': themed('--lf-text-muted', '#8e98ac'),
        // Themed like `ember`: the pale dark-theme shades are about 1.9:1 on
        // white, so the light theme swaps in darker ink (see globals.css).
        success: themed('--lf-success', '#7CCFA6'),
        danger: themed('--lf-danger', '#E98282'),
      },
      borderRadius: {
        DEFAULT: '0.25rem',
        lg: '0.5rem',
        xl: '0.75rem',
        full: '9999px',
        mockup: '32px',
      },
      spacing: {
        'container-max': '1240px',
        gutter: '24px',
        'margin-desktop': '64px',
        'margin-mobile': '24px',
        'section-gap': '120px',
      },
      fontFamily: {
        // Hub display face — loaded only by the (marketing) layout. The
        // app shell stays on Geist; the hub's voice is Bricolage.
        display: ['var(--font-display)', 'Geist', 'sans-serif'],
        'hero-h1': ['Geist', 'sans-serif'],
        'hero-h1-mobile': ['Geist', 'sans-serif'],
        'section-h2': ['Geist', 'sans-serif'],
        'section-h2-mobile': ['Geist', 'sans-serif'],
        'body-md': ['Geist', 'sans-serif'],
        'body-lg': ['Geist', 'sans-serif'],
        'label-sm': ['Geist', 'sans-serif'],
        'label-xs': ['Geist', 'sans-serif'],
      },
      fontSize: {
        'hero-h1': ['80px', { lineHeight: '1.1', letterSpacing: '0', fontWeight: '600' }],
        'hero-h1-mobile': ['40px', { lineHeight: '1.2', fontWeight: '600' }],
        'section-h2': ['52px', { lineHeight: '1.2', fontWeight: '600' }],
        'section-h2-mobile': ['32px', { lineHeight: '1.2', fontWeight: '600' }],
        'body-md': ['15px', { lineHeight: '1.5', fontWeight: '400' }],
        'body-lg': ['18px', { lineHeight: '1.6', fontWeight: '400' }],
        'label-sm': ['14px', { lineHeight: '20px', fontWeight: '500' }],
        'label-xs': ['12px', { lineHeight: '16px', fontWeight: '500' }],
      },
      boxShadow: {
        mockup:
          'inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 20px 40px -10px rgba(143, 184, 255, 0.05)',
        'mockup-hover':
          'inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 24px 48px -12px rgba(143, 184, 255, 0.08)',
      },
      backgroundImage: {
        'calm-future':
          'radial-gradient(circle at 50% 0%, rgba(143,184,255,0.10), transparent 34%), linear-gradient(180deg, #070A0F 0%, #0B1018 55%, #070A0F 100%)',
      },
      /**
       * Calm Future motion tokens — sourced 1:1 from
       * design_stitch/lobbyforge_animated_desktop_shell/code.html.
       *
       * Naming mirrors the Tailwind convention (`animate-<name>`), so a
       * future Stitch export translates directly. The `@keyframes` blocks
       * are duplicated as raw CSS in globals.css (under the components
       * layer) for non-Tailwind consumers (.stagger-*, .speaking-ring).
       */
      animation: {
        'fade-in-right': 'fadeInRight 0.6s ease-out forwards',
        'fade-in-left': 'fadeInLeft 0.6s ease-out forwards',
        'fade-in-up': 'fadeInUp 0.5s ease-out forwards',
        'pulse-soft': 'pulseSoft 3s ease-in-out infinite',
        'speaking-pulse': 'speakingPulse 2s ease-in-out infinite',
      },
      keyframes: {
        fadeInRight: {
          '0%': { opacity: '0', transform: 'translateX(-20px)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
        fadeInLeft: {
          '0%': { opacity: '0', transform: 'translateX(20px)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
        fadeInUp: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          // `none`: a lingering transform (animation `forwards`) creates a
          // stacking context that covered the voice roster's menu.
          '100%': { opacity: '1', transform: 'none' },
        },
        pulseSoft: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.6' },
        },
        speakingPulse: {
          '0%, 100%': { boxShadow: '0 0 0 2px #7CCFA6' },
          '50%': { boxShadow: '0 0 0 4px rgba(124, 207, 166, 0.4)' },
        },
      },
    },
  },
  plugins: [forms, containerQueries],
};

export default config;
