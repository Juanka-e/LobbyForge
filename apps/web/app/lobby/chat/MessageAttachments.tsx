'use client';

import { useState } from 'react';
import { ImageLightbox } from '@/components/ImageLightbox';
import { useT } from '@/lib/i18n/client';
import type { MessageAttachment } from '@/lib/chat/types';

/**
 * A message's images: one at its own shape (up to about 400×300), two to
 * four as a grid. The space is reserved from the stored size before the
 * bytes arrive, so nothing below moves. A click opens the viewer.
 */

const MAX_WIDTH = 400;
const MAX_HEIGHT = 300;

/** The box of a single image: never enlarged, never past the limits. 4:3 when the size is unknown. */
export function imageBox(width: number | null, height: number | null): { width: number; aspectRatio: string } {
  if (!width || !height) return { width: 320, aspectRatio: '4 / 3' };
  const scale = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height);
  return { width: Math.max(48, Math.round(width * scale)), aspectRatio: `${width} / ${height}` };
}

export function MessageAttachments({ attachments }: { attachments: MessageAttachment[] }) {
  const t = useT();
  const [open, setOpen] = useState<MessageAttachment | null>(null);
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const single = attachments.length === 1;
  const altOf = (one: MessageAttachment) => (one.filename ? t('chat.image.named', { name: one.filename }) : t('chat.image.unnamed'));

  return (
    <div
      data-message-images={attachments.length}
      className={single ? 'mt-1' : 'mt-1 grid w-full max-w-[400px] grid-cols-2 gap-1 overflow-hidden rounded-xl'}
    >
      {attachments.map((one, index) => {
        const box = single ? imageBox(one.width, one.height) : undefined;
        // Three: the first takes the whole top row.
        const shape = single ? 'rounded-xl' : attachments.length === 3 && index === 0 ? 'col-span-2 aspect-[2/1]' : 'aspect-[4/3]';
        if (broken.has(one.id)) {
          return (
            <span
              key={one.id}
              style={box}
              className={`grid max-w-full place-items-center gap-1 bg-surface-container p-3 text-center text-xs text-text-muted ${shape}`}
            >
              <span>
                <span className="material-symbols-outlined text-[20px]" aria-hidden>broken_image</span>
                <span className="block">{t('chat.image.broken')}</span>
              </span>
            </span>
          );
        }
        return (
          <button
            key={one.id}
            type="button"
            onClick={() => setOpen(one)}
            aria-label={t('chat.image.open', { name: altOf(one) })}
            style={box}
            className={`block max-w-full overflow-hidden bg-surface-container transition-[filter] hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary ${shape}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- same-origin attachment route, already sized */}
            <img
              src={one.url}
              alt={altOf(one)}
              width={one.width ?? undefined}
              height={one.height ?? undefined}
              loading="lazy"
              decoding="async"
              onError={() => setBroken((current) => new Set(current).add(one.id))}
              className="size-full object-cover"
            />
          </button>
        );
      })}
      <ImageLightbox open={open !== null} src={open?.url ?? null} alt={open ? altOf(open) : ''} onClose={() => setOpen(null)} />
    </div>
  );
}
