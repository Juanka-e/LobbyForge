'use client';

import type { ReactNode } from 'react';
import { useT } from '@/lib/i18n/client';
import { useHydrated } from '@/lib/use-hydrated';
import { formatDaySeparator } from '@/lib/chat-time';

/** The rule between two days of conversation; "New" joins it when the first unread message starts the day. */
export function DaySeparator({ at, unread = false }: { at: string; unread?: boolean }) {
  const t = useT();
  // The day is the reader's (their time zone), not the server's: worked
  // out in the browser, after hydration.
  const hydrated = useHydrated();
  const line = `h-px flex-1 ${unread ? 'bg-ember' : 'bg-border-subtle'}`;
  return (
    <div className="mx-4 mt-5 flex items-center gap-3" role="separator" data-new-divider={unread ? 'true' : undefined}>
      <div className={line} />
      <span className="text-xs font-semibold text-text-muted">{hydrated ? formatDaySeparator(at, t) : '\u00a0'}</span>
      <div className={line} />
      {unread ? <NewTag /> : null}
    </div>
  );
}

/** Above the first message the reader has not seen. */
export function NewMessagesDivider() {
  return (
    <div className="mx-4 mt-4 flex items-center gap-3" role="separator" data-new-divider="true">
      <div className="h-px flex-1 bg-ember" />
      <NewTag />
    </div>
  );
}

function NewTag() {
  const t = useT();
  return <span className="text-xs font-semibold text-ember">{t('chat.divider.new')}</span>;
}

/**
 * "Ada is typing…". Its line is always there, so the transcript does not
 * jump when somebody starts.
 */
export function TypingLine({ typers }: { typers: string[] }) {
  const t = useT();
  return (
    <div data-typing className="flex h-6 flex-none items-center gap-2 px-5 text-xs text-text-muted">
      {typers.length > 0 ? (
        <>
          <span className="flex gap-0.5" aria-hidden>
            {[0, 150, 300].map((delay) => (
              <span key={delay} className="size-1.5 rounded-full bg-text-muted motion-safe:animate-pulse" style={{ animationDelay: `${delay}ms` }} />
            ))}
          </span>
          <span className="truncate">
            {typers.length === 1
              ? t('lobbyMain.chat.typingOne', { first: typers[0] ?? '' })
              : typers.length === 2
                ? t('lobbyMain.chat.typingTwo', { first: typers[0] ?? '', second: typers[1] ?? '' })
                : t('lobbyMain.chat.typingMany', { first: typers[0] ?? '', count: typers.length - 1 })}
          </span>
        </>
      ) : null}
    </div>
  );
}

/** Reads each new message out once, politely. */
export function ChatAnnouncer({ text }: { text: { seq: number; text: string } | null }) {
  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only" data-chat-announcer>
      <span key={text?.seq ?? 0}>{text?.text ?? ''}</span>
    </div>
  );
}

/** The start of a conversation. */
export function TranscriptStart({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return (
    <div className="px-4 pb-4 pt-10">
      {icon}
      <h1 className="mt-4 text-2xl font-semibold text-text-primary">{title}</h1>
      <p className="mt-1 text-[15px] leading-[22px] text-text-secondary">{body}</p>
    </div>
  );
}

/** A pill along the top: something worth scrolling up for, or a search through history. */
export function TopPill({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-auto flex min-h-9 items-center gap-2 rounded-full border border-border-strong bg-surface-raised px-3.5 text-[13px] font-medium text-text-primary shadow-lg">
      {children}
    </div>
  );
}
