'use client';

import { useT } from '@/lib/i18n/client';
import { MESSAGE_MAX_CHARS } from '@/lib/message-limits';

/** The counter shows up for the last stretch only. */
const SHOW_FROM = 300;

/** Characters left, once the limit is near; negative past it. */
export function CharacterCount({ length, className = '' }: { length: number; className?: string }) {
  const t = useT();
  const left = MESSAGE_MAX_CHARS - length;
  if (left > SHOW_FROM) return null;
  return (
    <span
      data-character-count
      className={`flex-none text-xs font-medium tabular-nums ${left < 0 ? 'text-danger' : 'text-text-muted'} ${className}`}
    >
      <span aria-hidden>{left}</span>
      <span className="sr-only">{left < 0 ? t('chat.limit.over', { count: -left }) : t('chat.limit.left', { count: left })}</span>
    </span>
  );
}
