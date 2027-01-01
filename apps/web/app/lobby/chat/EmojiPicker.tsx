'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useT } from '@/lib/i18n/client';
import { EMOJI_CATEGORIES, emojiName, searchEmoji, type EmojiCategory } from '@/lib/chat/emoji-data';
import { recentEmoji, rememberEmoji } from '@/lib/chat/emoji';
import { enterAddsLine } from './AutoTextarea';

/**
 * The emoji picker: search, the recent ones, then every category. Loaded
 * only when it opens (see EmojiPopover); everything in it is local.
 *
 * Keyboard: type to search, Enter takes the first match, Arrow-Down goes
 * into the grid, the arrows, Home and End move there, Arrow-Up from the
 * top row comes back. Escape is the popover's.
 */

const COLUMNS = 9;

const TAB_ICON: Record<EmojiCategory | 'recent', string> = {
  recent: 'schedule',
  smileys: 'mood',
  people: 'waving_hand',
  symbols: 'favorite',
  nature: 'pets',
  food: 'restaurant',
  activity: 'sports_esports',
  objects: 'lightbulb',
  places: 'directions_car',
};

interface Section {
  id: EmojiCategory | 'recent' | 'results';
  emoji: string[];
}

/** Where an arrow key goes in a grid made of sections; null leaves the grid at the top. */
export function moveInGrid(sizes: readonly number[], from: number, key: string): number | null {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  if (key === 'ArrowRight') return Math.min(total - 1, from + 1);
  if (key === 'ArrowLeft') return Math.max(0, from - 1);
  let section = 0;
  let start = 0;
  while (section < sizes.length - 1 && from >= start + sizes[section]!) {
    start += sizes[section]!;
    section += 1;
  }
  const at = from - start;
  const column = at % COLUMNS;
  const size = sizes[section]!;
  if (key === 'ArrowDown') {
    if (at + COLUMNS < size) return from + COLUMNS;
    const lastRow = Math.floor((size - 1) / COLUMNS);
    if (Math.floor(at / COLUMNS) < lastRow) return start + size - 1;
    const next = sizes[section + 1];
    return next === undefined ? from : start + size + Math.min(column, next - 1);
  }
  if (at - COLUMNS >= 0) return from - COLUMNS;
  if (section === 0) return null;
  const above = sizes[section - 1]!;
  const lastRowStart = Math.floor((above - 1) / COLUMNS) * COLUMNS;
  return start - above + Math.min(lastRowStart + column, above - 1);
}

export default function EmojiPicker({ onPick }: { onPick: (emoji: string, keepOpen: boolean) => void }) {
  const t = useT();
  const baseId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  // Read once: the row must not reshuffle under the pointer while picking.
  const [recent] = useState(recentEmoji);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const searching = query.trim().length > 0;
  const sections = useMemo<Section[]>(() => {
    if (searching) return [{ id: 'results', emoji: searchEmoji(query).map((entry) => entry.emoji) }];
    return [
      ...(recent.length > 0 ? [{ id: 'recent' as const, emoji: recent }] : []),
      ...EMOJI_CATEGORIES.map((category) => ({ id: category.id, emoji: category.emoji.map((entry) => entry.emoji) })),
    ];
  }, [query, recent, searching]);
  const flat = useMemo(() => sections.flatMap((section) => section.emoji), [sections]);

  useEffect(() => {
    // On a phone the field would bring up the keyboard over the picker.
    if (!enterAddsLine()) searchRef.current?.focus({ preventScroll: true });
  }, []);

  function pick(emoji: string, keepOpen: boolean) {
    rememberEmoji(emoji);
    onPick(emoji, keepOpen);
  }

  function focusAt(index: number) {
    setActive(index);
    const button = gridRef.current?.querySelector<HTMLElement>(`[data-emoji-index="${index}"]`);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView?.({ block: 'nearest' });
  }

  function onGridKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = moveInGrid(sections.map((section) => section.emoji.length), active, event.key);
    if (next === null) searchRef.current?.focus();
    else focusAt(next);
  }

  function openCategory(id: string) {
    setQuery('');
    // After the search results gave way to the categories.
    requestAnimationFrame(() => {
      const heading = document.getElementById(`${baseId}-${id}`);
      const grid = gridRef.current;
      if (heading && grid) grid.scrollTop = heading.offsetTop - grid.offsetTop;
    });
  }

  const tabs: Array<EmojiCategory | 'recent'> = [
    ...(recent.length > 0 ? (['recent'] as const) : []),
    ...EMOJI_CATEGORIES.map((category) => category.id),
  ];
  const shown = hovered ?? flat[active] ?? null;
  let index = -1;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="p-2 pb-1">
        <div className="relative">
          <span className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-text-muted" aria-hidden>search</span>
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' && flat.length > 0) {
                event.preventDefault();
                focusAt(0);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                const first = searching ? flat[0] : undefined;
                if (first) pick(first, event.shiftKey);
              }
            }}
            aria-label={t('chat.emoji.search')}
            placeholder={t('chat.emoji.search')}
            autoComplete="off"
            className="h-9 w-full rounded-lg border border-border-subtle bg-surface-container pl-9 pr-3 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-primary focus:ring-0"
          />
        </div>
      </div>

      <div className="flex items-center justify-between px-2 pb-1" role="group" aria-label={t('chat.emoji.categories')}>
        {tabs
          .map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => openCategory(id)}
              aria-label={t(`chat.emoji.category.${id}`)}
              title={t(`chat.emoji.category.${id}`)}
              className="grid size-8 place-items-center rounded-md text-text-muted transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden>{TAB_ICON[id]}</span>
            </button>
          ))}
      </div>

      <div ref={gridRef} onKeyDown={onGridKey} onMouseLeave={() => setHovered(null)} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
        {flat.length === 0 ? <p className="px-2 py-8 text-center text-sm text-text-muted">{t('chat.emoji.none')}</p> : null}
        {sections.map((section) =>
          section.emoji.length === 0 ? null : (
            <section key={section.id} aria-labelledby={`${baseId}-${section.id}`}>
              <h3 id={`${baseId}-${section.id}`} className="px-1 pb-1 pt-2 text-xs font-semibold text-text-muted">
                {section.id === 'results' ? t('chat.emoji.results') : t(`chat.emoji.category.${section.id}`)}
              </h3>
              <div className="grid grid-cols-9">
                {section.emoji.map((emoji) => {
                  index += 1;
                  const at = index;
                  return (
                    <button
                      key={emoji}
                      type="button"
                      data-emoji={emoji}
                      data-emoji-index={at}
                      tabIndex={at === active ? 0 : -1}
                      aria-label={emojiName(emoji, t.locale)}
                      onFocus={() => setActive(at)}
                      onMouseEnter={() => setHovered(emoji)}
                      onClick={(event) => pick(emoji, event.shiftKey)}
                      className="grid aspect-square place-items-center rounded-md text-[22px] leading-none hover:bg-surface-container-high focus-visible:bg-surface-container-high focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
                    >
                      <span aria-hidden>{emoji}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )
        )}
      </div>

      <div aria-hidden className="flex h-10 flex-none items-center gap-2 border-t border-border-subtle px-3 text-sm text-text-secondary">
        {shown ? (
          <>
            <span className="text-[20px] leading-none">{shown}</span>
            <span className="truncate">{emojiName(shown, t.locale)}</span>
          </>
        ) : null}
      </div>
    </div>
  );
}
