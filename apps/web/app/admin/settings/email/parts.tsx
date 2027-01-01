'use client';

import type { ReactNode } from 'react';
import { Radio } from '@/components/ui/Controls';
import { Notice } from '@/components/ui/Page';
import { buttonClass, hintClass as kitHint, labelClass } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';

export { inputClass, selectClass, textareaClass } from '@/components/ui/styles';
export const fieldLabel = `mb-1.5 block ${labelClass}`;
export const hintClass = `mt-1.5 max-w-2xl text-pretty ${kitHint}`;
export const secondaryButton = buttonClass('secondary', 'sm');

export function LockedNote({ name }: { name: string }) {
  const t = useT();
  return (
    <p className={`mt-1.5 flex items-center gap-1.5 ${kitHint}`}>
      <span className="material-symbols-outlined text-[16px]" aria-hidden>
        lock
      </span>
      <span>{t('adminSettings.email.lockedBy', { name })}</span>
    </p>
  );
}

export function Note({ icon = 'info', tone = 'muted', children }: { icon?: string; tone?: 'muted' | 'warning'; children: ReactNode }) {
  if (tone === 'warning') {
    return (
      <Notice tone="warning" icon={icon}>
        {children}
      </Notice>
    );
  }
  return (
    <p className="flex gap-2 text-sm leading-6 text-text-secondary">
      <span className="material-symbols-outlined text-[20px] leading-6 text-text-muted" aria-hidden>
        {icon}
      </span>
      <span className="min-w-0 max-w-2xl text-pretty">{children}</span>
    </p>
  );
}

export interface Choice<T extends string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

/** Radios with a description each (verification mode). */
export function ChoiceCards<T extends string>(props: {
  name: string;
  legend: string;
  value: T;
  disabled?: boolean;
  choices: Array<Choice<T>>;
  onChange: (value: T) => void;
  describedBy?: string;
}) {
  return (
    <fieldset disabled={props.disabled} className="min-w-0" aria-describedby={props.describedBy}>
      <legend className="sr-only">{props.legend}</legend>
      {props.choices.map((choice) => (
        <Radio
          key={choice.value}
          name={props.name}
          value={choice.value}
          checked={props.value === choice.value}
          disabled={props.disabled || choice.disabled}
          onSelect={() => props.onChange(choice.value)}
          label={choice.label}
          hint={choice.description}
        />
      ))}
    </fieldset>
  );
}
