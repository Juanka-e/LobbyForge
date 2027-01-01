'use client';

import type { ReactNode } from 'react';
import { Modal, ModalCancelButton } from '@/components/Modal';
import { Button } from './Button';

/**
 * "Are you sure?" for something that cannot be taken back. It opens on
 * Cancel, so Enter never deletes anything by accident.
 */
export function ConfirmDialog({
  title,
  confirmLabel,
  busy = false,
  danger = true,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirmLabel: ReactNode;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal
      open
      size="sm"
      title={title}
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={busy} autoFocus />
          <Button variant={danger ? 'danger-solid' : 'primary'} disabled={busy} aria-busy={busy || undefined} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children ? <div className="text-pretty text-sm leading-6 text-text-secondary">{children}</div> : null}
    </Modal>
  );
}
