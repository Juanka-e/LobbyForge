'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Avatar } from '@/components/Avatar';
import type { AdminMenuLink } from '@/lib/admin-sections';
import { useT } from '@/lib/i18n/client';
import { channelIcon, type ChannelKind } from './channel-kind';
import { useLiveMembers } from './LiveMembersProvider';
import { useLobbyVoice } from './LobbyVoiceProvider';
import { useProfileCard } from './ProfileCardProvider';
import { rankJumpItems } from './quick-switcher-rank';

/**
 * Ctrl/Cmd+K: jump to any channel, room, person or settings page by typing
 * a few letters of it. The sidebar shows a button for it, so it can be
 * found without knowing the shortcut.
 *
 * Focus never leaves the field: the arrows move the highlighted option
 * (aria-activedescendant), Enter goes, Escape closes.
 */

const MAX_RESULTS = 12;

const SETTINGS: ReadonlyArray<{ href: string; icon: string; labelKey: string }> = [
  { href: '/settings/my-account', icon: 'person', labelKey: 'settings.nav.user.account' },
  { href: '/settings/profile', icon: 'badge', labelKey: 'settings.nav.user.profile' },
  { href: '/settings/appearance', icon: 'palette', labelKey: 'settings.nav.user.appearance' },
  { href: '/settings/voice-video', icon: 'mic', labelKey: 'settings.nav.user.voiceVideo' },
  { href: '/settings/notifications', icon: 'notifications', labelKey: 'settings.nav.user.notifications' },
  { href: '/settings/keybinds', icon: 'keyboard', labelKey: 'settings.nav.user.keybinds' },
  { href: '/settings/accessibility', icon: 'accessibility_new', labelKey: 'settings.nav.user.accessibility' },
];

interface Channel {
  id: string;
  name: string;
  kind?: ChannelKind;
}

interface JumpItem {
  key: string;
  label: string;
  /** Also matched, never shown on its own (a username). */
  alias?: string | null;
  group: string;
  icon?: string;
  person?: { id: string; avatarUrl?: string | null };
  go: () => void;
}

export function QuickSwitcher({
  textChannels,
  voiceChannels,
  adminMenu,
}: {
  textChannels: readonly Channel[];
  voiceChannels: readonly Channel[];
  adminMenu: readonly AdminMenuLink[];
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [shortcut, setShortcut] = useState('Ctrl K');

  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcut('⌘ K');
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setOpen((value) => !value);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        data-mobile-nav-close
        className="flex h-9 w-full items-center gap-2 rounded-lg bg-surface-container px-2.5 text-left text-[13px] text-text-secondary transition-colors hover:bg-surface-container-high hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span className="material-symbols-outlined text-[18px]" aria-hidden>search</span>
        <span className="min-w-0 flex-1 truncate">{t('lobby.jump.trigger')}</span>
        <kbd className="hidden flex-none font-sans text-[11px] text-text-secondary md:inline" aria-hidden>{shortcut}</kbd>
      </button>
      {open ? (
        <SwitcherDialog
          textChannels={textChannels}
          voiceChannels={voiceChannels}
          adminMenu={adminMenu}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function SwitcherDialog({
  textChannels,
  voiceChannels,
  adminMenu,
  onClose,
}: {
  textChannels: readonly Channel[];
  voiceChannels: readonly Channel[];
  adminMenu: readonly AdminMenuLink[];
  onClose: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const voice = useLobbyVoice();
  const profile = useProfileCard();
  const members = useLiveMembers()?.members;
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const listId = useId();

  // Focus goes back to where it was, unless the destination took it.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => {
      if (!document.activeElement || document.activeElement === document.body) before?.focus?.();
    };
  }, []);

  const items = useMemo<JumpItem[]>(() => {
    const list: JumpItem[] = [];
    for (const channel of textChannels) {
      list.push({
        key: `c:${channel.id}`,
        label: channel.name,
        group: t('lobby.jump.group.channel'),
        icon: channelIcon(channel.kind),
        go: () => voice.setActiveTextChannel(channel.id, channel.name),
      });
    }
    for (const channel of voiceChannels) {
      list.push({
        key: `v:${channel.id}`,
        label: channel.name,
        group: t('lobby.jump.group.voice'),
        icon: channelIcon(channel.kind ?? 'voice'),
        go: () =>
          voice.activeChannelId === channel.id ? voice.setMainViewMode('voice') : void voice.connectToChannel(channel.id),
      });
    }
    if (profile) {
      for (const member of members ?? []) {
        list.push({
          key: `m:${member.id}`,
          label: member.name,
          alias: member.username,
          group: t('lobby.jump.group.person'),
          person: { id: member.id, avatarUrl: member.avatarUrl },
          go: () => profile.openProfile({ userId: member.id }),
        });
      }
    }
    for (const entry of SETTINGS) {
      list.push({ key: entry.href, label: t(entry.labelKey), group: t('lobby.jump.group.settings'), icon: entry.icon, go: () => router.push(entry.href) });
    }
    for (const entry of adminMenu) {
      list.push({ key: entry.href, label: t(entry.labelKey), group: t('lobby.jump.group.community'), icon: entry.icon, go: () => router.push(entry.href) });
    }
    return list;
  }, [textChannels, voiceChannels, adminMenu, members, profile, voice, router, t]);

  const results = useMemo(
    () => rankJumpItems(items, query, t.locale).slice(0, MAX_RESULTS),
    [items, query, t.locale]
  );
  const active = Math.min(cursor, Math.max(0, results.length - 1));

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const choose = useCallback(
    (item: JumpItem | undefined) => {
      if (!item) return;
      onClose();
      item.go();
    },
    [onClose]
  );

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Composing (an IME, a dead key): Enter and the arrows belong to it.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setCursor((active + step + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(results[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'Tab') {
      event.preventDefault();
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/50 px-3 pt-[12vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('lobby.jump.title')}
        className="w-full max-w-[560px] overflow-hidden rounded-xl border border-border-strong bg-surface-raised shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-border-subtle px-4">
          <span className="material-symbols-outlined text-[20px] text-text-muted" aria-hidden>search</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(0);
            }}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
            aria-label={t('lobby.jump.title')}
            placeholder={t('lobby.jump.placeholder')}
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            className="h-14 min-w-0 flex-1 bg-transparent text-[16px] text-text-primary !outline-none placeholder:text-text-muted"
          />
        </div>
        {results.length === 0 ? (
          <p className="px-4 py-6 text-center text-[14px] text-text-secondary" role="status">
            {t('lobby.jump.empty', { query })}
          </p>
        ) : null}
        <ul ref={listRef} id={listId} role="listbox" aria-label={t('lobby.jump.title')} className="max-h-[50vh] overflow-y-auto p-1.5 empty:hidden">
          {results.map((item, index) => (
            <li
              key={item.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseMove={() => setCursor(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(item)}
              className={`flex h-10 cursor-pointer items-center gap-3 rounded-lg px-2.5 ${index === active ? 'bg-surface-container-high' : ''}`}
            >
              {item.person ? (
                <Avatar userId={item.person.id} name={item.label} avatarUrl={item.person.avatarUrl} locale={t.locale} size={24} />
              ) : (
                <span className="material-symbols-outlined grid w-6 place-items-center text-[20px] text-text-muted" aria-hidden>{item.icon}</span>
              )}
              <span className="min-w-0 truncate text-[14px] font-medium text-text-primary">{item.label}</span>
              {item.alias ? <span className="min-w-0 truncate text-[12px] text-text-secondary">@{item.alias}</span> : null}
              <span className="ml-auto flex-none text-[12px] text-text-secondary">{item.group}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body
  );
}
