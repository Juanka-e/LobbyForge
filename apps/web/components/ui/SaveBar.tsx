'use client';

import type { ReactNode } from 'react';
import { Button } from './Button';
import { SaveBarPortal } from './SaveBarSlot';

/**
 * Unsaved changes: what happened, and the way to keep or drop them. It
 * sits under the page (see SaveBarSlot), and only while there is something
 * to say — pass `open={false}` when nothing changed.
 */
export function SaveBar({
  open = true,
  message,
  tone = 'neutral',
  busy = false,
  canSave,
  saveLabel,
  savingLabel,
  resetLabel,
  onSave,
  onReset,
  type = 'button',
  form,
}: {
  open?: boolean;
  message: ReactNode;
  tone?: 'neutral' | 'success' | 'danger';
  busy?: boolean;
  canSave: boolean;
  saveLabel: ReactNode;
  savingLabel?: ReactNode;
  resetLabel?: ReactNode;
  onSave?: () => void;
  onReset?: () => void;
  /** `submit` with `form`, when the page is a real form. */
  type?: 'button' | 'submit';
  form?: string;
}) {
  if (!open) return null;
  return (
    <SaveBarPortal>
      <div
        role="region"
        aria-label={typeof saveLabel === 'string' ? saveLabel : undefined}
        className="border-t border-border-subtle bg-surface px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-10"
      >
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-x-6 gap-y-2.5">
          <p
            role={tone === 'danger' ? 'alert' : 'status'}
            className={`flex min-w-0 flex-1 basis-56 items-center gap-2 text-sm ${tone === 'danger' ? 'text-danger' : 'text-text-secondary'}`}
          >
            {tone === 'neutral' ? null : (
              <span className={`material-symbols-outlined text-[18px] ${tone === 'danger' ? 'text-danger' : 'text-success'}`} aria-hidden>
                {tone === 'danger' ? 'error' : 'check_circle'}
              </span>
            )}
            <span className="min-w-0">{message}</span>
          </p>
          <div className="flex flex-none gap-2">
            {onReset ? (
              <Button variant="ghost" onClick={onReset} disabled={busy || !canSave}>
                {resetLabel}
              </Button>
            ) : null}
            <Button variant="primary" type={type} form={form} onClick={onSave} disabled={busy || !canSave} aria-busy={busy || undefined}>
              {busy ? (savingLabel ?? saveLabel) : saveLabel}
            </Button>
          </div>
        </div>
      </div>
    </SaveBarPortal>
  );
}
