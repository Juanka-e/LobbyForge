/**
 * The class lists every screen outside the lobby shares. Sizes are in rem
 * so "Larger text" (Settings → Accessibility) scales them.
 *
 *   page title   20px semibold      section title  15px semibold
 *   body         14px               hint           13px
 */

export const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

export const pageTitleClass = 'text-xl font-semibold text-text-primary';
export const sectionTitleClass = 'text-[0.9375rem] font-semibold leading-6 text-text-primary';
export const hintClass = 'text-[0.8125rem] leading-5 text-text-muted';
export const labelClass = 'text-sm font-medium text-text-primary';
export const linkClass = `font-medium text-primary underline-offset-2 hover:underline rounded-sm ${FOCUS_RING}`;

const fieldBase =
  'rounded-lg border border-border-strong bg-surface-container text-sm text-text-primary placeholder:text-text-muted ' +
  'focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary ' +
  'aria-[invalid=true]:border-danger disabled:cursor-not-allowed disabled:opacity-60';

/** Text inputs: full width, 36px (40px on touch screens). */
export const inputClass = `block h-9 w-full min-w-0 px-3 py-0 read-only:bg-transparent read-only:text-text-secondary [@media(pointer:coarse)]:h-10 ${fieldBase}`;
/** The same field at the size of the signed-out pages (44px). */
export const inputLgClass = `block h-11 w-full min-w-0 px-3.5 py-0 ${fieldBase}`;
export const selectClass = `block h-9 w-full min-w-0 py-0 pl-3 pr-9 [@media(pointer:coarse)]:h-10 ${fieldBase}`;
export const textareaClass = `block w-full min-w-0 resize-y px-3 py-2 ${fieldBase}`;

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'danger-solid' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary:
    'bg-primary font-semibold text-on-primary hover:brightness-110 disabled:bg-surface-container-high disabled:text-text-muted disabled:hover:brightness-100',
  secondary:
    'border border-border-strong bg-transparent font-medium text-text-primary hover:bg-surface-container disabled:text-text-muted disabled:hover:bg-transparent',
  danger:
    'border border-danger/50 bg-transparent font-medium text-danger hover:bg-danger/10 disabled:border-border-strong disabled:text-text-muted disabled:hover:bg-transparent',
  'danger-solid':
    'bg-danger font-semibold text-background hover:brightness-110 disabled:bg-surface-container-high disabled:text-text-muted',
  ghost: 'font-medium text-text-secondary hover:bg-surface-container hover:text-text-primary disabled:text-text-muted disabled:hover:bg-transparent',
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 px-3 text-[0.8125rem]',
  md: 'h-9 gap-2 px-3.5 text-sm',
  lg: 'h-11 gap-2 px-4 text-[0.9375rem]',
};

/** The button look, for `<button>` (see `Button`) and for links. */
export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', extra = ''): string {
  return [
    'inline-flex flex-none select-none items-center justify-center whitespace-nowrap rounded-lg transition-[background-color,color,filter] duration-150 disabled:cursor-not-allowed [@media(pointer:coarse)]:min-h-10',
    BUTTON_SIZE[size],
    BUTTON_VARIANT[variant],
    FOCUS_RING,
    extra,
  ]
    .filter(Boolean)
    .join(' ');
}
