'use client';

import { useT } from '@/lib/i18n/client';
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, canRetry, type UploadItem } from '@/lib/chat/uploads';

const MEGABYTE = 1024 * 1024;

/** The images going out with the next message: thumbnail, progress, what went wrong, and a way out. */
export function AttachmentTray({
  items,
  overLimit,
  onRemove,
  onRetry,
}: {
  items: UploadItem[];
  overLimit: boolean;
  onRemove: (key: string) => void;
  onRetry: (key: string) => void;
}) {
  const t = useT();
  if (items.length === 0 && !overLimit) return null;
  return (
    <div className="border-b border-border-subtle p-3" data-attachment-tray>
      {items.length > 0 ? (
        <ul className="flex flex-wrap gap-3" aria-label={t('chat.upload.list')}>
          {items.map((item) => {
            const name = item.file.name || t('chat.image.unnamed');
            const failed = item.status === 'error';
            return (
              <li key={item.key} className="w-28" data-upload-status={item.status}>
                <div className={`relative h-24 overflow-hidden rounded-lg border bg-surface-container ${failed ? 'border-danger' : 'border-border-subtle'}`}>
                  {item.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a local object URL
                    <img src={item.previewUrl} alt="" className={`size-full object-cover ${item.status === 'done' ? '' : 'opacity-50'}`} />
                  ) : (
                    <span className="grid size-full place-items-center text-text-muted">
                      <span className="material-symbols-outlined text-[28px]" aria-hidden>broken_image</span>
                    </span>
                  )}
                  {item.status === 'uploading' || item.status === 'queued' ? (
                    <div
                      role="progressbar"
                      aria-label={t('chat.upload.progress', { name })}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(item.progress * 100)}
                      className="absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-background"
                    >
                      <div className="h-full origin-left rounded-full bg-primary transition-transform" style={{ transform: `scaleX(${item.progress})` }} />
                    </div>
                  ) : null}
                  {failed && canRetry(item.error) ? (
                    <button
                      type="button"
                      onClick={() => onRetry(item.key)}
                      className="absolute inset-x-2 bottom-2 h-7 rounded-md border border-border-strong bg-surface-raised text-xs font-medium text-text-primary hover:bg-surface-container-high focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      {t('chat.upload.retry')}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onRemove(item.key)}
                    aria-label={t('chat.upload.remove', { name })}
                    title={t('chat.upload.remove', { name })}
                    className="absolute right-1 top-1 grid size-7 place-items-center rounded-md border border-border-strong bg-surface-raised text-text-secondary hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden>close</span>
                  </button>
                </div>
                {failed ? (
                  <p role="alert" className="mt-1 text-xs leading-4 text-danger">
                    {t(`chat.upload.error.${item.error ?? 'failed'}`, { max: MAX_ATTACHMENT_BYTES / MEGABYTE })}
                  </p>
                ) : (
                  <p className="mt-1 truncate text-xs text-text-muted" title={name}>
                    {name}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {overLimit ? (
        <p role="alert" className={`text-xs text-danger ${items.length > 0 ? 'mt-2' : ''}`}>
          {t('chat.upload.tooMany', { max: MAX_ATTACHMENTS })}
        </p>
      ) : null}
    </div>
  );
}
