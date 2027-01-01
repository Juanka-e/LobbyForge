'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { handleEmailUnverified } from '@/components/email-verification/email-status-store';
import { MAX_ATTACHMENTS, checkFile, uploadAttachment, type UploadItem } from '@/lib/chat/uploads';

let nextKey = 0;

/**
 * The images waiting to be posted with the next message. Each uploads as
 * soon as it is added; the message then only names them. Leaving the
 * channel stops what is still going up — coming back (the draft keeps the
 * files) starts it again.
 */
export function useUploads(url: string | null, initial: UploadItem[]) {
  const [items, setItems] = useState<UploadItem[]>(initial);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const running = useRef(new Map<string, () => void>());
  /** More files than fit were offered. */
  const [overLimit, setOverLimit] = useState(false);

  const patch = useCallback((key: string, change: Partial<UploadItem>) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)));
  }, []);

  useEffect(() => {
    if (!url) return;
    for (const item of items) {
      if (item.status === 'done' || item.status === 'error' || running.current.has(item.key)) continue;
      const { result, abort } = uploadAttachment(url, item.file, (progress) => patch(item.key, { status: 'uploading', progress }));
      running.current.set(item.key, abort);
      void result.then((answer) => {
        running.current.delete(item.key);
        if (answer.ok) patch(item.key, { status: 'done', progress: 1, attachment: answer.attachment });
        else {
          // The composer locks with its own notice.
          handleEmailUnverified(answer.status, answer.body);
          patch(item.key, { status: 'error', error: answer.error });
        }
      });
    }
  }, [items, patch, url]);

  useEffect(() => {
    const active = running.current;
    return () => {
      for (const abort of active.values()) abort();
      active.clear();
    };
  }, []);

  const add = useCallback((files: Iterable<File>) => {
    const offered = [...files];
    const room = MAX_ATTACHMENTS - itemsRef.current.length;
    setOverLimit(offered.length > room);
    const added = offered.slice(0, Math.max(0, room)).map<UploadItem>((file) => {
      const error = checkFile(file);
      nextKey += 1;
      return {
        key: `upload-${nextKey}`,
        file,
        previewUrl: error ? '' : URL.createObjectURL(file),
        status: error ? 'error' : 'queued',
        progress: 0,
        ...(error ? { error } : {}),
      };
    });
    if (added.length > 0) setItems((current) => [...current, ...added]);
  }, []);

  const remove = useCallback((key: string) => {
    running.current.get(key)?.();
    running.current.delete(key);
    const item = itemsRef.current.find((x) => x.key === key);
    if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
    setOverLimit(false);
    setItems((current) => current.filter((x) => x.key !== key));
  }, []);

  const retry = useCallback((key: string) => patch(key, { status: 'queued', progress: 0, error: undefined }), [patch]);

  /** Take them all out for posting. Their thumbnails stay valid until `releaseUploads`. */
  const take = useCallback((): UploadItem[] => {
    const taken = itemsRef.current;
    setItems([]);
    setOverLimit(false);
    return taken;
  }, []);

  /** Put back what could not be posted. */
  const restore = useCallback((back: UploadItem[]) => {
    if (back.length > 0) setItems((current) => [...back, ...current].slice(0, MAX_ATTACHMENTS));
  }, []);

  return { items, itemsRef, overLimit, add, remove, retry, take, restore };
}

export function releaseUploads(items: UploadItem[]): void {
  for (const item of items) if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
}
