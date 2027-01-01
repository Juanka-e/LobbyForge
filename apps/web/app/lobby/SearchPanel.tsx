'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n/client';
import { formatRelativeStamp, highlightParts } from './search-text';

/**
 * Search and pinned messages, beside the chat. Both are the same list from
 * `GET /api/servers/{id}/messages/search`: the server looks through every
 * message the viewer may read, not only the ones loaded here. Choosing a
 * result opens its channel at that message.
 */

const MIN_QUERY = 2;
/** The API refuses more. */
const MAX_QUERY = 100;
const DEBOUNCE_MS = 300;
const PAGE_SIZE = 25;

export interface SearchHit {
  id: string;
  channelId: string;
  channelName: string;
  userId: string | null;
  authorName: string | null;
  content: string;
  createdAt: string;
  attachments?: Array<{ id: string }>;
}

type Status = 'idle' | 'loading' | 'ready' | 'error';

export function SearchPanel({
  serverId,
  mode,
  channelId,
  channelName,
  avatarFor,
  onJump,
  onClose,
}: {
  serverId: string;
  mode: 'search' | 'pinned';
  /** The open channel: what "pinned" lists and "this channel" narrows to. */
  channelId: string | null;
  channelName: string;
  avatarFor: (userId: string) => string | null;
  onJump: (hit: SearchHit) => void;
  onClose: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const [query, setQuery] = useState('');
  const [onlyHere, setOnlyHere] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  /** The newest request: a slower, older answer is dropped. */
  const request = useRef(0);

  const term = query.trim();
  const scope = mode === 'pinned' || onlyHere ? channelId : null;
  const ready = mode === 'pinned' ? Boolean(channelId) : term.length >= MIN_QUERY;

  useEffect(() => {
    if (mode === 'search') inputRef.current?.focus();
    else closeRef.current?.focus();
  }, [mode]);

  async function read(before: string | null) {
    const mine = ++request.current;
    setStatus('loading');
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (mode === 'pinned') params.set('pinned', '1');
    else params.set('q', term);
    if (scope) params.set('channelId', scope);
    if (before) params.set('before', before);
    try {
      const res = await fetch(`/api/servers/${encodeURIComponent(serverId)}/messages/search?${params}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (mine !== request.current) return;
      if (!res.ok) {
        setStatus('error');
        return;
      }
      const body = (await res.json()) as { messages?: SearchHit[]; hasMore?: boolean };
      if (mine !== request.current) return;
      const page = body.messages ?? [];
      setHits((current) => (before ? [...current, ...page] : page));
      setHasMore(Boolean(body.hasMore));
      setStatus('ready');
    } catch {
      if (mine === request.current) setStatus('error');
    }
  }
  const readRef = useRef(read);
  readRef.current = read;

  useEffect(() => {
    request.current += 1;
    setHits([]);
    setHasMore(false);
    if (!ready) {
      setStatus('idle');
      return;
    }
    setStatus('loading');
    const timer = window.setTimeout(() => void readRef.current(null), mode === 'pinned' ? 0 : DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [mode, term, scope, ready]);

  const title = mode === 'pinned' ? t('lobby.search.pinnedTitle', { channel: channelName }) : t('lobby.search.title');

  return (
    <section
      role="search"
      aria-labelledby={titleId}
      data-testid="search-panel"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
      className="absolute inset-y-0 right-0 z-20 flex w-full flex-col border-l border-border-subtle bg-surface shadow-xl sm:w-[400px]"
    >
      <header className="flex h-14 flex-none items-center justify-between gap-2 border-b border-border-subtle pl-16 pr-3 sm:pl-4">
        <h2 id={titleId} className="min-w-0 truncate text-[15px] font-semibold text-text-primary">{title}</h2>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={t('lobby.search.close')}
          title={t('lobby.search.close')}
          className="grid size-8 flex-none place-items-center rounded-lg text-text-secondary transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span className="material-symbols-outlined text-[20px]" aria-hidden>close</span>
        </button>
      </header>

      {mode === 'search' ? (
        <div className="flex-none space-y-2.5 border-b border-border-subtle p-3">
          <div className="relative">
            <span className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-text-muted" aria-hidden>search</span>
            <input
              ref={inputRef}
              type="search"
              value={query}
              maxLength={MAX_QUERY}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t('lobby.search.field')}
              placeholder={t('lobby.search.field')}
              className="h-10 w-full rounded-lg border border-border-strong bg-background pl-9 pr-3 text-[14px] text-text-primary placeholder:text-text-muted focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>
          {channelId ? (
            <label className="flex items-center gap-2 text-[13px] text-text-secondary">
              <input type="checkbox" checked={onlyHere} onChange={(event) => setOnlyHere(event.target.checked)} className="size-4 accent-[var(--lf-user-accent)]" />
              {t('lobby.search.onlyHere', { channel: channelName })}
            </label>
          ) : null}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto p-2" aria-busy={status === 'loading'}>
        <p role="status" className={status === 'ready' && hits.length > 0 ? 'sr-only' : 'px-3 py-8 text-center text-[14px] text-text-secondary'}>
          {status === 'idle'
            ? t('lobby.search.hint')
            : status === 'loading'
              ? hits.length === 0 ? t('lobby.search.loading') : ''
              : status === 'error'
                ? t('lobby.search.error')
                : hits.length === 0
                  ? mode === 'pinned' ? t('lobby.search.noPins') : t('lobby.search.noResults')
                  : t('lobby.search.count', { count: hits.length })}
        </p>
        <ul className="space-y-1">
          {hits.map((hit) => {
            const author = hit.authorName ?? t('lobbyMain.chat.unknownUser');
            const images = hit.attachments?.length ?? 0;
            return (
              <li key={hit.id}>
                <button
                  type="button"
                  onClick={() => onJump(hit)}
                  data-search-hit={hit.id}
                  className="flex w-full gap-2.5 rounded-lg p-2.5 text-left transition-colors hover:bg-surface-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <Avatar userId={hit.userId} name={author} avatarUrl={hit.userId ? avatarFor(hit.userId) : null} locale={t.locale} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="truncate text-[14px] font-semibold text-text-primary">{author}</span>
                      <time dateTime={hit.createdAt} className="flex-none text-[12px] text-text-secondary">{formatRelativeStamp(hit.createdAt, t.locale)}</time>
                    </span>
                    {mode === 'search' ? <span className="block truncate text-[12px] text-text-secondary">#{hit.channelName}</span> : null}
                    {hit.content ? (
                      <span className="mt-0.5 line-clamp-3 whitespace-pre-line break-words text-[14px] leading-5 text-text-primary">
                        {highlightParts(hit.content, mode === 'search' ? term : '', t.locale).map((part, index) =>
                          part.match ? <mark key={index} className="rounded-sm bg-ember/30 text-text-primary">{part.text}</mark> : part.text
                        )}
                      </span>
                    ) : null}
                    {images > 0 ? (
                      <span className="mt-0.5 flex items-center gap-1 text-[12px] text-text-secondary">
                        <span className="material-symbols-outlined text-[16px]" aria-hidden>image</span>
                        {t('lobby.search.images', { count: images })}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {hasMore ? (
          <button
            type="button"
            disabled={status === 'loading'}
            onClick={() => void read(hits[hits.length - 1]?.createdAt ?? null)}
            className="mt-2 h-10 w-full rounded-lg text-[13px] font-medium text-primary transition-colors hover:bg-surface-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
          >
            {t('lobby.search.more')}
          </button>
        ) : null}
      </div>
    </section>
  );
}
