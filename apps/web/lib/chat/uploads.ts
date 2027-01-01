import { asAttachment } from './payload';
import type { MessageAttachment } from './types';

/** Images on a message: the limits of the attachments route, checked before anything is sent. */
export const MAX_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const ATTACHMENT_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;

export type UploadError = 'type' | 'size' | 'dimensions' | 'empty' | 'guest' | 'forbidden' | 'timedOut' | 'quota' | 'daily' | 'rate' | 'email' | 'network' | 'failed';

export interface UploadItem {
  key: string;
  file: File;
  /** An object URL for the thumbnail. */
  previewUrl: string;
  status: 'queued' | 'uploading' | 'done' | 'error';
  /** 0–1. */
  progress: number;
  attachment?: MessageAttachment;
  error?: UploadError;
}

/** Why a file cannot be attached, before it is sent. */
export function checkFile(file: { type: string; size: number }): UploadError | null {
  if (!(ATTACHMENT_TYPES as readonly string[]).includes(file.type)) return 'type';
  if (file.size === 0) return 'empty';
  if (file.size > MAX_ATTACHMENT_BYTES) return 'size';
  return null;
}

/** A retry of these can work; the others will be refused again. */
export function canRetry(error: UploadError | undefined): boolean {
  return error === 'network' || error === 'rate' || error === 'failed' || error === 'timedOut';
}

/** What a refusal means, from the status and the route's `code`. */
export function uploadErrorOf(status: number, code: unknown): UploadError {
  const text = typeof code === 'string' ? code : '';
  if (text === 'email_unverified') return 'email';
  if (text.includes('guest')) return 'guest';
  if (text === 'timed_out' || text === 'actor_timed_out') return 'timedOut';
  // Deleting images makes room in the quota, not in the day's allowance.
  if (text === 'upload_budget_exceeded') return 'daily';
  if (text.includes('quota') || status === 507) return 'quota';
  if (status === 413) return 'size';
  if (text === 'image_dimensions') return 'dimensions';
  if (status === 415 || text.includes('type') || text.includes('image')) return 'type';
  if (status === 429) return 'rate';
  if (status === 401 || status === 403) return 'forbidden';
  return 'failed';
}

export type UploadResult =
  | { ok: true; attachment: MessageAttachment }
  | { ok: false; error: UploadError; status: number; body: unknown };

/**
 * Send one image as raw bytes. XMLHttpRequest and not `fetch`: only it
 * reports how much has gone up. Aborting settles nothing.
 */
export function uploadAttachment(
  url: string,
  file: File,
  onProgress: (fraction: number) => void
): { result: Promise<UploadResult>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const result = new Promise<UploadResult>((resolve) => {
    xhr.open('POST', url);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name || 'image'));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(1, event.loaded / event.total));
    };
    xhr.onerror = () => resolve({ ok: false, error: 'network', status: 0, body: null });
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // A proxy's own error page.
      }
      const attachment = xhr.status >= 200 && xhr.status < 300 ? asAttachment((body as { attachment?: unknown } | null)?.attachment) : null;
      if (attachment) resolve({ ok: true, attachment });
      else {
        const code = (body as { code?: unknown } | null)?.code;
        resolve({ ok: false, error: uploadErrorOf(xhr.status, code), status: xhr.status, body });
      }
    };
    xhr.send(file);
  });
  return { result, abort: () => xhr.abort() };
}
