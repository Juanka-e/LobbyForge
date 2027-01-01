'use client';

import type { ReactNode } from 'react';
import { Modal } from '@/components/Modal';


/** The shared dialog with its buttons as `footer`; mark the button it opens on with `data-autofocus`. */
export function Dialog({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <Modal open title={title} onClose={onClose} footer={footer} size="lg">
      <div className="text-pretty text-sm leading-6 text-text-secondary">{children}</div>
    </Modal>
  );
}
