'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/lib/i18n/client';

/**
 * Files dragged anywhere over the conversation (the centre column around
 * `anchor`) land in its composer. Returns the overlay shown meanwhile.
 */
export function useFileDrop(anchor: RefObject<HTMLElement | null>, enabled: boolean, onFiles: (files: File[]) => void): ReactNode {
  const t = useT();
  const [area, setArea] = useState<HTMLElement | null>(null);
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;

  useEffect(() => {
    const element = anchor.current?.closest<HTMLElement>('main');
    if (!enabled || !element) return;
    // Entering a child fires before leaving its parent: count both.
    let depth = 0;
    const withFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const enter = (event: DragEvent) => {
      if (!withFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setArea(element);
    };
    const over = (event: DragEvent) => {
      if (withFiles(event)) event.preventDefault();
    };
    const leave = (event: DragEvent) => {
      if (!withFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setArea(null);
    };
    const drop = (event: DragEvent) => {
      depth = 0;
      setArea(null);
      if (!withFiles(event)) return;
      event.preventDefault();
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) onFilesRef.current(files);
    };
    element.addEventListener('dragenter', enter);
    element.addEventListener('dragover', over);
    element.addEventListener('dragleave', leave);
    element.addEventListener('drop', drop);
    return () => {
      element.removeEventListener('dragenter', enter);
      element.removeEventListener('dragover', over);
      element.removeEventListener('dragleave', leave);
      element.removeEventListener('drop', drop);
      setArea(null);
    };
  }, [anchor, enabled]);

  if (!area) return null;
  return createPortal(
    <div data-drop-overlay className="pointer-events-none absolute inset-0 z-40 grid place-items-center bg-background/85 p-4">
      <div className="grid size-full place-items-center rounded-xl border-2 border-dashed border-primary">
        <p className="flex items-center gap-2 text-[15px] font-semibold text-text-primary">
          <span className="material-symbols-outlined text-[24px]" aria-hidden>add_photo_alternate</span>
          {t('chat.upload.drop')}
        </p>
      </div>
    </div>,
    area
  );
}
