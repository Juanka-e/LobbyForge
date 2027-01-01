import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { buttonClass, FOCUS_RING, type ButtonSize, type ButtonVariant } from './styles';

type NativeButton = ButtonHTMLAttributes<HTMLButtonElement>;

/** A text button. `type` defaults to "button": a form's submit says so. */
export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  className = '',
  type = 'button',
  children,
  ref,
  ...rest
}: NativeButton & { variant?: ButtonVariant; size?: ButtonSize; icon?: string; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref} type={type} className={buttonClass(variant, size, className)} {...rest}>
      {icon ? (
        <span className="material-symbols-outlined text-[18px]" aria-hidden>
          {icon}
        </span>
      ) : null}
      {children}
    </button>
  );
}

/** An icon-only button: 32px, 40px on touch screens. The label is its name and its tooltip. */
export function IconButton({
  icon,
  label,
  danger = false,
  pressed,
  className = '',
  ref,
  ...rest
}: Omit<NativeButton, 'children' | 'aria-label' | 'title'> & {
  icon: string;
  label: string;
  danger?: boolean;
  /** Set for a toggle button (a panel it opens, a mode it turns on). */
  pressed?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  const tone = danger
    ? 'text-danger hover:bg-danger/10'
    : pressed
      ? 'bg-primary/15 text-primary'
      : 'text-text-secondary hover:bg-surface-container hover:text-text-primary';
  return (
    <button
      ref={ref}
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      className={`grid size-8 flex-none place-items-center rounded-md transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent [@media(pointer:coarse)]:size-10 ${tone} ${FOCUS_RING} ${className}`}
      {...rest}
    >
      <IconGlyph icon={icon} />
    </button>
  );
}

function IconGlyph({ icon }: { icon: string }): ReactNode {
  return (
    <span className="material-symbols-outlined text-[20px]" aria-hidden>
      {icon}
    </span>
  );
}
