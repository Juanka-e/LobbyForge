'use client';

import {
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { useT } from '@/lib/i18n/client';
import { Row } from './Page';
import { FOCUS_RING, hintClass, inputClass,
  inputLgClass, labelClass, selectClass, textareaClass } from './styles';

/** An on/off switch. Give it `label`, or `labelledBy` when its row names it. */
export function Switch({
  checked,
  onChange,
  label,
  labelledBy,
  describedBy,
  disabled = false,
  id,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-10 flex-none rounded-full border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? 'border-primary bg-primary' : 'border-text-muted bg-surface-container'
      } ${FOCUS_RING}`}
    >
      <span
        aria-hidden
        className={`absolute top-1/2 size-4 -translate-y-1/2 rounded-full transition-[left,background-color] duration-150 ${
          checked ? 'left-[1.1875rem] bg-on-primary' : 'left-[0.1875rem] bg-text-muted'
        }`}
      />
    </button>
  );
}

/** A `Row` whose control is a switch; the row's label names it. */
export function SwitchRow({
  label,
  hint,
  checked,
  onChange,
  disabled = false,
  children,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const hintId = useId();
  return (
    <Row
      label={label}
      hint={hint}
      hintId={hintId}
      disabled={disabled}
      control={<Switch checked={checked} onChange={onChange} disabled={disabled} label={label} describedBy={hint ? hintId : undefined} />}
    >
      {children}
    </Row>
  );
}

export interface Choice<T extends string> {
  value: T;
  label: string;
  /** Longer explanation, as a tooltip (segments) or a line (cards). */
  hint?: string;
  icon?: string;
  /** The label's language when it is not the page's: a language's own name. */
  lang?: string;
}

/** Arrow keys, Home and End inside a radio group; returns the index to pick, or null. */
export function nextChoice(event: KeyboardEvent, index: number, count: number): number | null {
  const rtl = document.documentElement.dir === 'rtl';
  switch (event.key) {
    case 'ArrowDown':
      return (index + 1) % count;
    case 'ArrowUp':
      return (index - 1 + count) % count;
    case 'ArrowRight':
      return (index + (rtl ? -1 : 1) + count) % count;
    case 'ArrowLeft':
      return (index + (rtl ? 1 : -1) + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** One of a few short options, side by side. A radio group: arrows move, one Tab stop. */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className = '',
  fullWidth = false,
}: {
  label: string;
  value: T;
  options: readonly Choice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
  fullWidth?: boolean;
}) {
  const group = useRef<HTMLDivElement | null>(null);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  function onKeyDown(event: KeyboardEvent, index: number) {
    const next = nextChoice(event, index, options.length);
    if (next === null) return;
    event.preventDefault();
    onChange(options[next]!.value);
    group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  }
  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      className={`${fullWidth ? 'flex w-full' : 'inline-flex max-w-full'} rounded-lg border border-border-subtle bg-surface p-0.5 ${className}`}
    >
      {options.map((option, index) => {
        const selected = index === selectedIndex;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={disabled}
            title={option.hint}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={`h-8 min-w-0 rounded-md px-3 text-[0.8125rem] font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 [@media(pointer:coarse)]:h-9 ${
              fullWidth ? 'flex-1' : ''
            } ${
              selected
                ? 'bg-surface-container-high text-text-primary'
                : 'text-text-secondary hover:text-text-primary'
            } ${FOCUS_RING}`}
          >
            <span className="block truncate">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The ring-and-dot of a radio. Decorative: the control around it has the role. */
export function RadioMark({ selected }: { selected: boolean }) {
  return (
    <span
      aria-hidden
      className={`grid size-[1.125rem] flex-none place-items-center rounded-full border-2 transition-colors duration-150 ${
        selected ? 'border-primary' : 'border-text-muted'
      }`}
    >
      {selected ? <span className="size-2 rounded-full bg-primary" /> : null}
    </span>
  );
}

/**
 * One of a few options that each need a sentence. A radio group of rows.
 * `manual`: the arrow keys only move, Space or Enter picks — for a choice
 * that cannot be passed through on the way to another (it reloads the page).
 */
export function RadioList<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  manual = false,
}: {
  label: string;
  value: T | null;
  options: readonly Choice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  manual?: boolean;
}) {
  const group = useRef<HTMLDivElement | null>(null);
  const selectedIndex = options.findIndex((option) => option.value === value);
  return (
    <div ref={group} role="radiogroup" aria-label={label} className="-mx-3">
      {options.map((option, index) => {
        const selected = index === selectedIndex;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (selectedIndex < 0 && index === 0) ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              const next = nextChoice(event, index, options.length);
              if (next === null) return;
              event.preventDefault();
              if (!manual) onChange(options[next]!.value);
              group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
            }}
            className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${
              selected ? 'bg-primary/10' : 'hover:bg-surface-container'
            } ${FOCUS_RING}`}
          >
            <span className="mt-px">
              <RadioMark selected={selected} />
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block ${labelClass}`} lang={option.lang}>
                {option.label}
              </span>
              {option.hint ? <span className={`mt-0.5 block text-pretty ${hintClass}`}>{option.hint}</span> : null}
            </span>
            {option.icon ? (
              <span className="material-symbols-outlined text-[20px] text-text-muted" aria-hidden>
                {option.icon}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

interface CheckProps {
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  name?: string;
  className?: string;
  /** Hooks for tests and styles on the label. */
  [data: `data-${string}`]: string | undefined;
}

/** A native checkbox in the app's colours, with its text. */
export function Checkbox({
  label,
  hint,
  checked,
  onChange,
  disabled = false,
  name,
  className = '',
  ...data
}: CheckProps & { onChange: (value: boolean) => void }) {
  const hintId = useId();
  return (
    <label className={`flex items-start gap-3 py-1 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${className}`} {...data}>
      <span className="relative mt-px grid size-[1.125rem] flex-none place-items-center">
        <input
          type="checkbox"
          name={name}
          checked={checked}
          disabled={disabled}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => onChange(event.target.checked)}
          className={`peer absolute inset-0 m-0 size-full cursor-[inherit] rounded border-2 border-text-muted bg-transparent checked:border-primary checked:bg-primary checked:bg-none hover:checked:border-primary hover:checked:bg-primary focus:ring-0 focus:ring-offset-0 focus:checked:border-primary focus:checked:bg-primary ${FOCUS_RING}`}
        />
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className="pointer-events-none relative size-3 fill-none stroke-on-primary stroke-[2.5] opacity-0 peer-checked:opacity-100"
        >
          <path d="m3 8.5 3.5 3.5L13 4.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <CheckText label={label} hint={hint} hintId={hintId} />
    </label>
  );
}

/** A native radio button in the same look. Radios of one group share `name`. */
export function Radio({
  label,
  hint,
  checked,
  onSelect,
  disabled = false,
  name,
  value,
  describedBy,
  className = '',
  ...data
}: CheckProps & {
  name: string;
  value?: string;
  onSelect: () => void;
  /** Said instead of the hint, e.g. why the option is off. */
  describedBy?: string;
}) {
  const hintId = useId();
  return (
    <label className={`flex items-start gap-3 py-1 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${className}`} {...data}>
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        aria-describedby={describedBy ?? (hint ? hintId : undefined)}
        onChange={onSelect}
        className={`m-0 mt-px size-[1.125rem] flex-none cursor-[inherit] border-2 border-text-muted bg-transparent checked:border-[5px] checked:border-primary checked:bg-transparent checked:bg-none hover:checked:border-primary hover:checked:bg-transparent focus:ring-0 focus:ring-offset-0 focus:checked:border-primary focus:checked:bg-transparent ${FOCUS_RING}`}
      />
      <CheckText label={label} hint={hint} hintId={hintId} />
    </label>
  );
}

function CheckText({ label, hint, hintId }: { label: ReactNode; hint?: ReactNode; hintId: string }) {
  return (
    <span className="min-w-0 break-words">
      <span className={`block ${labelClass}`}>{label}</span>
      {hint ? (
        <span id={hintId} className={`mt-0.5 block text-pretty ${hintClass}`}>
          {hint}
        </span>
      ) : null}
    </span>
  );
}

/** What `Field` hands its control, so label, hint and error are all announced. */
export interface FieldIds {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

/** A labelled form control with room for a hint and an error. */
export function Field({
  label,
  hint,
  error,
  trailing,
  className = '',
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** At the right of the label: a counter, "optional", a link. */
  trailing?: ReactNode;
  className?: string;
  children: (ids: FieldIds) => ReactNode;
}) {
  const id = useId();
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ');
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className={labelClass}>
          {label}
        </label>
        {trailing ? <span className={`flex-none tabular-nums ${hintClass}`}>{trailing}</span> : null}
      </div>
      {children({ id, 'aria-describedby': described || undefined, 'aria-invalid': error ? true : undefined })}
      {hint ? (
        <p id={`${id}-hint`} className={`mt-1.5 text-pretty ${hintClass}`}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-pretty text-[0.8125rem] leading-5 text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** A control is full width unless it is given a width of its own. */
function sized(base: string, className: string): string {
  return /(^|\s)w-/.test(className) ? `${base.replace(' w-full', '')} ${className}` : `${base} ${className}`;
}

interface InputExtras {
  ref?: Ref<HTMLInputElement>;
  /** The 44px field of the signed-out pages. */
  large?: boolean;
}

export function TextInput({ className = '', large = false, ref, ...rest }: InputHTMLAttributes<HTMLInputElement> & InputExtras) {
  return <input ref={ref} className={sized(large ? inputLgClass : inputClass, className)} {...rest} />;
}

export function TextArea({ className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${textareaClass} ${className}`} {...rest} />;
}

export function Select({ className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={sized(selectClass, className)} {...rest}>
      {children}
    </select>
  );
}

/** A password field whose text can be shown. The ids come from `Field`. */
export function PasswordInput({
  className = '',
  large = false,
  ref,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & InputExtras) {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input
        ref={ref}
        type={shown ? 'text' : 'password'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        maxLength={128}
        className={`${large ? inputLgClass : inputClass} pr-11 ${className}`}
        {...rest}
      />
      <button
        type="button"
        aria-pressed={shown}
        aria-label={t('shell.password.show')}
        title={t(shown ? 'shell.password.hide' : 'shell.password.show')}
        onClick={() => setShown((value) => !value)}
        className={`absolute inset-y-0 right-1 my-auto grid size-8 place-items-center rounded-md text-text-muted transition-colors duration-150 hover:text-text-primary ${FOCUS_RING}`}
      >
        <span className="material-symbols-outlined text-[20px]" aria-hidden>
          {shown ? 'visibility_off' : 'visibility'}
        </span>
      </button>
    </div>
  );
}

/** A search box. `label` names it; the placeholder only hints. */
export function SearchInput({
  label,
  className = '',
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string }) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <span
        className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-text-muted"
        aria-hidden
      >
        search
      </span>
      <input type="search" aria-label={label} placeholder={rest.placeholder ?? label} className={`${inputClass} pl-9`} {...rest} />
    </div>
  );
}

/** A 0–100 slider with its value. */
export function SliderRow({
  label,
  hint,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  hint?: string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const id = useId();
  return (
    <Row
      stack
      label={label}
      hint={hint}
      labelFor={id}
      control={
        <span className="flex items-center gap-3 sm:w-64">
          <input
            id={id}
            type="range"
            min={0}
            max={100}
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(Number(event.target.value))}
            className={`h-6 min-w-0 flex-1 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`}
          />
          <output htmlFor={id} className="w-10 flex-none text-right text-sm tabular-nums text-text-secondary">
            {new Intl.NumberFormat(t.locale, { style: 'percent' }).format(value / 100)}
          </output>
        </span>
      }
    />
  );
}
