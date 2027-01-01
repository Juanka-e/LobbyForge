'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, IconButton } from '@/components/ui/Button';
import { useT } from '@/lib/i18n/client';
import { focusableWithin, useFocusTrap } from '@/lib/use-focus-trap';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  size?: ModalSize;
  children: ReactNode;
  /** Optional footer; if omitted a default close affordance is not added. */
  footer?: ReactNode;
  /** Disable the close-on-Escape behavior (e.g. for blocking dialogs). */
  disableEscape?: boolean;
  /** Disable clicking the backdrop to close. */
  disableBackdropClose?: boolean;
}

const SIZE_CLASS: Record<ModalSize, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-2xl',
};

/** The open dialogs, oldest first: Escape belongs to the last one only. */
const openDialogs: symbol[] = [];

/**
 * Every dialog's shell: title, scrolling body, buttons. Rendered into
 * <body>, it locks the page's scroll, keeps the keyboard inside, closes on
 * Escape and on a backdrop click, and hands focus back where it came from.
 * It opens on the control marked `data-autofocus`, else the first one of its
 * body, not on the close button.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  size = 'md',
  children,
  footer,
  disableEscape = false,
  disableBackdropClose = false,
}: ModalProps) {
  const t = useT();
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const firstControl = useRef<HTMLElement | null>(null);
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  // Before the trap's own effect, which reads it once per opening.
  useEffect(() => {
    firstControl.current = open
      ? (panelRef.current?.querySelector<HTMLElement>('[data-autofocus]') ??
        (bodyRef.current ? focusableWithin(bodyRef.current)[0] : null) ??
        null)
      : null;
  }, [open]);
  useFocusTrap(panelRef, { active: open, initialFocus: firstControl });

  const [dialogId] = useState(() => Symbol('dialog'));
  useEffect(() => {
    if (!open) return;
    openDialogs.push(dialogId);
    return () => {
      openDialogs.splice(openDialogs.indexOf(dialogId), 1);
    };
  }, [open, dialogId]);

  useEffect(() => {
    if (!open || disableEscape) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || openDialogs.at(-1) !== dialogId) return;
      event.preventDefault();
      onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, disableEscape, onClose, dialogId]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      // Only a click that began out here: dragging a selection out of a field is not one.
      onClick={(event) => {
        if (disableBackdropClose || !pressedBackdrop.current || event.target !== event.currentTarget) return;
        onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`lf-pop-in flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-xl border border-border-strong bg-surface-raised shadow-2xl outline-none sm:rounded-xl ${SIZE_CLASS[size]}`}
      >
        {title || description ? (
          <header className="flex items-start justify-between gap-4 px-5 pb-3 pt-5">
            <div className="min-w-0">
              {title ? (
                <h2 id={titleId} className="text-balance text-lg font-semibold leading-7 text-text-primary">
                  {title}
                </h2>
              ) : null}
              {description ? (
                <p id={descriptionId} className="mt-0.5 text-pretty text-sm leading-6 text-text-secondary">
                  {description}
                </p>
              ) : null}
            </div>
            <IconButton icon="close" label={t('shell.modal.close')} onClick={onClose} className="-mr-1.5 -mt-0.5" />
          </header>
        ) : null}
        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-1">
          {children}
        </div>
        {footer ? (
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>,
    document.body
  );
}

export function ModalCancelButton({
  onClick,
  children,
  disabled = false,
  autoFocus = false,
}: {
  onClick: () => void;
  /** Defaults to the translated "Cancel". */
  children?: ReactNode;
  disabled?: boolean;
  /** The dialog opens on this button (a question with a destructive answer). */
  autoFocus?: boolean;
}) {
  const t = useT();
  return (
    <Button onClick={onClick} disabled={disabled} data-autofocus={autoFocus || undefined}>
      {children ?? t('common.cancel')}
    </Button>
  );
}

export function ModalPrimaryButton({
  onClick,
  children,
  disabled = false,
  loading = false,
  tone = 'primary',
  icon,
  type = 'button',
  form,
}: {
  onClick?: () => void;
  children: ReactNode;
  disabled?: boolean;
  loading?: boolean;
  tone?: 'primary' | 'danger';
  icon?: string;
  /** `submit` with `form`, when the body is a real form. */
  type?: 'button' | 'submit';
  form?: string;
}) {
  const t = useT();
  return (
    <Button
      variant={tone === 'danger' ? 'danger-solid' : 'primary'}
      type={type}
      form={form}
      icon={icon}
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading ? t('shell.modal.working') : children}
    </Button>
  );
}
