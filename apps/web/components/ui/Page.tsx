import type { ReactNode } from 'react';
import { hintClass, labelClass, pageTitleClass, sectionTitleClass } from './styles';

/*
 * The layout pieces of a settings or admin page. No hooks, so server and
 * client components both use them. Sections are set apart by space and a
 * hairline; rows by hairlines. Nothing here draws a box around a box.
 */

export function PageHeader({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** Buttons at the right of the title. */
  actions?: ReactNode;
  /** More under the description: a docs link, counters. */
  children?: ReactNode;
}) {
  return (
    // Room on the right for the frame's close button, which floats over the corner.
    <header className="mb-8 pr-12 xl:pr-0">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-2xl">
          <h1 className={`${pageTitleClass} text-balance`}>{title}</h1>
          {description ? <p className="mt-1 text-pretty text-sm leading-6 text-text-secondary">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children ? <div className="mt-3">{children}</div> : null}
    </header>
  );
}

/** One titled part of a page. Consecutive sections are divided by a hairline. */
export function Section({
  id,
  title,
  titleId,
  description,
  actions,
  children,
  className = '',
  ...data
}: {
  id?: string;
  title: ReactNode;
  titleId?: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
}) {
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className={`scroll-mt-6 border-t border-border-subtle pt-7 first-of-type:border-t-0 first-of-type:pt-0 [&:not(:first-of-type)]:mt-9 ${className}`}
      {...data}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 max-w-2xl">
          <h2 id={titleId} className={sectionTitleClass}>
            {title}
          </h2>
          {description ? <p className="mt-0.5 text-pretty text-sm leading-6 text-text-secondary">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** A stack of `Row`s with hairlines between them. */
export function Rows({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`divide-y divide-border-subtle ${className}`}>{children}</div>;
}

/**
 * A setting: its name and what it does on the left, the control on the
 * right. `labelFor` ties the name to a native control; a `Switch` or a
 * `SegmentedControl` carries its own accessible name instead. On a narrow
 * screen a wide control (`stack`) goes under the text.
 */
export function Row({
  label,
  hint,
  labelFor,
  labelId,
  hintId,
  control,
  children,
  stack = false,
  disabled = false,
}: {
  label: ReactNode;
  hint?: ReactNode;
  labelFor?: string;
  labelId?: string;
  hintId?: string;
  control?: ReactNode;
  /** Full width under the row: an open editor, an error. */
  children?: ReactNode;
  stack?: boolean;
  disabled?: boolean;
}) {
  const Label = labelFor ? 'label' : 'p';
  return (
    <div className="py-3.5">
      <div
        className={
          stack
            ? 'flex flex-col gap-x-8 gap-y-3 sm:flex-row sm:items-center sm:justify-between'
            : 'flex items-center justify-between gap-x-8 gap-y-3'
        }
      >
        <div className={`min-w-0 ${disabled ? 'opacity-60' : ''}`}>
          <Label id={labelId} {...(labelFor ? { htmlFor: labelFor } : {})} className={`block ${labelClass}`}>
            {label}
          </Label>
          {hint ? (
            <p id={hintId} className={`mt-0.5 text-pretty ${hintClass}`}>
              {hint}
            </p>
          ) : null}
        </div>
        {control ? <div className={stack ? 'min-w-0 sm:flex-none' : 'flex-none'}>{control}</div> : null}
      </div>
      {children}
    </div>
  );
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const NOTICE_TONE: Record<Tone, { box: string; icon: string; glyph: string }> = {
  neutral: { box: 'border-border-subtle bg-surface', icon: 'text-text-muted', glyph: 'info' },
  info: { box: 'border-primary/30 bg-primary/10', icon: 'text-primary', glyph: 'info' },
  success: { box: 'border-success/40 bg-success/10', icon: 'text-success', glyph: 'check_circle' },
  warning: { box: 'border-ember/40 bg-ember/10', icon: 'text-ember', glyph: 'warning' },
  danger: { box: 'border-danger/40 bg-danger/10', icon: 'text-danger', glyph: 'error' },
};

/**
 * Something the page has to say: a result, a refusal, a warning. The text
 * is always the primary ink; the icon and the frame carry the tone.
 */
export function Notice({
  tone = 'neutral',
  icon,
  role,
  className = '',
  children,
}: {
  tone?: Tone;
  icon?: string;
  role?: 'status' | 'alert';
  className?: string;
  children: ReactNode;
}) {
  const style = NOTICE_TONE[tone];
  return (
    <div
      role={role ?? (tone === 'danger' ? 'alert' : tone === 'success' ? 'status' : undefined)}
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm leading-6 text-text-primary ${style.box} ${className}`}
    >
      <span className={`material-symbols-outlined mt-0.5 text-[20px] ${style.icon}`} aria-hidden>
        {icon ?? style.glyph}
      </span>
      <div className="min-w-0 flex-1 text-pretty">{children}</div>
    </div>
  );
}

/** A quiet remark at the end of a page or a section. */
export function Hint({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <p className={`max-w-2xl text-pretty ${hintClass} ${className}`}>{children}</p>;
}

/** Nothing here yet: what would be here, and how to get it. */
export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: string;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-border-strong px-6 py-9 text-center">
      <span className="material-symbols-outlined mb-1 text-[28px] text-text-muted" aria-hidden>
        {icon}
      </span>
      <p className={labelClass}>{title}</p>
      {children ? <p className={`max-w-md text-pretty ${hintClass}`}>{children}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

const BADGE_TONE: Record<Tone, string> = {
  neutral: 'bg-surface-container text-text-secondary',
  info: 'bg-primary/15 text-text-primary',
  success: 'bg-success/15 text-text-primary',
  warning: 'bg-ember/15 text-text-primary',
  danger: 'bg-danger/15 text-text-primary',
};

/** A short state or kind next to a name. */
export function Badge({
  tone = 'neutral',
  icon,
  className = '',
  children,
}: {
  tone?: Tone;
  icon?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex h-5 flex-none items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-xs font-medium ${BADGE_TONE[tone]} ${className}`}
    >
      {icon ? (
        <span className={`material-symbols-outlined text-[14px] ${tone === 'neutral' ? '' : NOTICE_TONE[tone].icon}`} aria-hidden>
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  );
}

/** Plain figures in a row, divided by hairlines. */
export function Stats({ items }: { items: ReadonlyArray<{ label: string; value: ReactNode; hint?: ReactNode }> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]">
      {items.map((item) => (
        <div key={item.label} className="min-w-0 border-l border-border-subtle pl-4">
          <dt className={hintClass}>{item.label}</dt>
          <dd className="mt-0.5 break-words text-lg font-semibold tabular-nums leading-7 text-text-primary">{item.value}</dd>
          {item.hint ? <dd className={hintClass}>{item.hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}
