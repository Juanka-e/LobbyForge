'use client';

import { useMemo } from 'react';
import { Avatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n/client';
import { chatPreviewText } from '@/lib/chat/format';
import type { ReplyPreview } from '@/lib/chat/types';

/**
 * The one line above a reply: who it answers and how that message began.
 * Pressing it goes to the original. A deleted or blocked original says so
 * and goes nowhere.
 */
export function ReplyLine({
  reply,
  author,
  avatarUrl,
  onJump,
}: {
  reply: ReplyPreview;
  author: string;
  avatarUrl?: string | null;
  onJump: (id: string) => void;
}) {
  const t = useT();
  const text = useMemo(() => chatPreviewText(reply.content), [reply.content]);
  const gone = reply.blocked ? t('chat.reply.blocked') : reply.deleted ? t('chat.reply.deleted') : null;
  return (
    <div data-reply-line={reply.id} className="flex items-center text-[13px] leading-5">
      {/* The hook from the avatar below up to the line. */}
      <span
        aria-hidden
        className="mr-1.5 mt-2 h-3 w-8 flex-none self-start rounded-tl-md border-l-2 border-t-2 border-border-strong [.lf-density-compact_&]:w-6"
        style={{ marginLeft: 20 }}
      />
      {gone ? (
        <span className="truncate italic text-text-muted">{gone}</span>
      ) : (
        <button
          type="button"
          onClick={() => onJump(reply.id)}
          aria-label={t('chat.reply.jump', { author, text: text || t('chat.reply.image') })}
          className="flex min-w-0 items-center gap-1.5 rounded text-left text-text-muted transition-colors hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Avatar userId={reply.userId} name={author} avatarUrl={avatarUrl} locale={t.locale} size={16} />
          <span className="max-w-[40%] flex-none truncate font-medium text-text-secondary">{author}</span>
          {text ? <span className="truncate">{text}</span> : null}
          {reply.hasAttachments ? (
            <span className="flex flex-none items-center gap-1">
              <span className="material-symbols-outlined text-[16px]" aria-hidden>image</span>
              {text ? null : t('chat.reply.image')}
            </span>
          ) : null}
        </button>
      )}
    </div>
  );
}
