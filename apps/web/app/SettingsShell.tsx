'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { createContext, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { SearchInput } from '@/components/ui/Controls';
import { SaveBarOutlet, SaveBarProvider } from '@/components/ui/SaveBarSlot';
import { FOCUS_RING } from '@/components/ui/styles';
import { type AdminSection } from '@/lib/admin-sections';
import { useT } from '@/lib/i18n/client';
import { SCROLL_REGION_FOCUS_CLASS } from '@/lib/scroll-region';
import SettingsModalFrame from './SettingsModalFrame';
import { communityNavGroups, filterNavGroups, isNavItemActive, USER_NAV_GROUPS } from './settings-nav';

/**
 * Canonical settings shell — used by every page under /admin/* and
 * /settings/*. Server components wrap their content in this client
 * component, which renders the grouped navigation, the scrolling page and,
 * under it, the save bar's own space (components/ui/SaveBarSlot.tsx).
 *
 * The community nav lists only the sections the viewer may open
 * (`sections`, from the page's `requireAdminSection` guard): a moderator
 * with Kick Members sees Members and nothing else, never a nav of links
 * that answer 404.
 *
 * On a phone the navigation is a page of its own: the bar at the top names
 * the open section and opens the list.
 *
 * Adding a new admin page:
 *   1. Add its section to `lib/admin-sections.ts` and its rule to
 *      `lib/admin-access.ts`, and its icon and group to `settings-nav.ts`.
 *   2. Create the route at apps/web/app/<href>/page.tsx, guarded with
 *      `requireAdminSection` (a test fails the build otherwise).
 *   3. Wrap the page body with <SettingsShell scope="community" sections={access.sections}>
 *      and build it from components/ui (PageHeader, Section, Rows, Row …).
 */

const SettingsShellContext = createContext(false);

type SettingsShellProps =
  | { scope: 'user'; children: ReactNode }
  /** `sections`: what the viewer may open — the page guard's `access.sections`. */
  | { scope: 'community'; sections: readonly AdminSection[]; children: ReactNode };

export default function SettingsShell(props: SettingsShellProps) {
  const { scope, children } = props;
  const t = useT();
  const nested = useContext(SettingsShellContext);
  const pathname = usePathname();
  const navId = useId();
  const [query, setQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const sections = props.scope === 'community' ? props.sections : null;
  const groups = useMemo(() => (sections ? communityNavGroups(sections) : USER_NAV_GROUPS), [sections]);
  const shown = useMemo(() => filterNavGroups(groups, query, (key) => t(key), t.locale), [groups, query, t]);
  const title = t(scope === 'community' ? 'settings.nav.communityTitle' : 'settings.nav.userTitle');
  const activeItem = groups.flatMap((group) => group.items).find((item) => isNavItemActive(item, pathname));
  const searchable = groups.reduce((count, group) => count + group.items.length, 0) > 9;

  // Picking a page on a phone closes the list.
  useEffect(() => setMenuOpen(false), [pathname]);

  // Route layouts own the canonical shell. Keep legacy page-level wrappers
  // harmless while those pages are migrated independently.
  if (nested) return children;

  return (
    <SettingsShellContext.Provider value>
      <SettingsModalFrame label={title}>
        <SaveBarProvider>
          <div className="flex h-dvh flex-col overflow-hidden bg-background md:flex-row">
            <aside
              className={`flex min-h-0 flex-col border-border-subtle bg-surface md:w-64 md:flex-none md:border-r ${
                menuOpen ? 'flex-1' : 'flex-none border-b md:border-b-0'
              }`}
            >
              <div className="flex h-14 flex-none items-center gap-2 px-3 pr-16 md:px-5 md:pr-5">
                <p className="hidden min-w-0 truncate text-[0.9375rem] font-semibold text-text-primary md:block">{title}</p>
                <button
                  type="button"
                  aria-expanded={menuOpen}
                  aria-controls={navId}
                  onClick={() => setMenuOpen((open) => !open)}
                  className={`flex h-10 min-w-0 items-center gap-1.5 rounded-lg px-2 text-left md:hidden ${FOCUS_RING}`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-xs text-text-muted">{title}</span>
                    <span className="block truncate text-[0.9375rem] font-semibold leading-5 text-text-primary">
                      {menuOpen || !activeItem ? t('settings.nav.openMenu') : t(activeItem.labelKey)}
                    </span>
                  </span>
                  <span className="material-symbols-outlined text-[20px] text-text-secondary" aria-hidden>
                    {menuOpen ? 'expand_less' : 'expand_more'}
                  </span>
                </button>
              </div>
              <div
                id={navId}
                className={`min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-4 md:flex ${menuOpen ? 'flex' : 'hidden'}`}
              >
                {searchable ? (
                  <SearchInput
                    label={t('settings.nav.search')}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      // Escape clears the search first; the next one closes settings.
                      if (event.key === 'Escape' && query) {
                        event.preventDefault();
                        setQuery('');
                      }
                    }}
                    className="mb-3 mt-1 flex-none"
                  />
                ) : null}
                <nav aria-label={title} className="space-y-5">
                  {shown.map((group) => (
                    <div key={group.id} role="group" aria-labelledby={`${navId}-${group.id}`}>
                      <p id={`${navId}-${group.id}`} className="px-2.5 pb-1 text-xs font-semibold text-text-muted">
                        {t(group.labelKey)}
                      </p>
                      {group.items.map((item) => {
                        const active = item === activeItem;
                        return (
                          <Link
                            key={item.href}
                            href={item.href as never}
                            aria-current={active ? 'page' : undefined}
                            onClick={() => setMenuOpen(false)}
                            className={`flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium transition-colors duration-150 [@media(pointer:coarse)]:h-10 ${
                              active
                                ? 'bg-surface-container-high text-text-primary'
                                : 'text-text-secondary hover:bg-surface-container hover:text-text-primary'
                            } ${FOCUS_RING}`}
                          >
                            <span
                              className={`material-symbols-outlined text-[20px] ${active ? 'text-primary' : 'text-text-muted'}`}
                              aria-hidden
                            >
                              {item.icon}
                            </span>
                            <span className="min-w-0 truncate">{t(item.labelKey)}</span>
                          </Link>
                        );
                      })}
                    </div>
                  ))}
                </nav>
                {shown.length === 0 ? (
                  <p role="status" className="px-2.5 text-sm text-text-muted">
                    {t('settings.nav.noMatch', { query })}
                  </p>
                ) : null}
              </div>
            </aside>
            <div className={`min-h-0 min-w-0 flex-1 flex-col md:flex ${menuOpen ? 'hidden' : 'flex'}`}>
              {/* The scrolling region takes keyboard focus, named after the open
                  section (see SCROLL_REGION_FOCUS_CLASS for why and how). A region,
                  not a main: the root layout already holds the page's one main. */}
              <div
                role="region"
                tabIndex={0}
                aria-label={activeItem ? t(activeItem.labelKey) : title}
                className={`min-h-0 min-w-0 flex-1 overflow-y-auto px-5 pb-16 pt-6 md:px-10 md:pt-10 ${SCROLL_REGION_FOCUS_CLASS}`}
              >
                <div className="mx-auto w-full max-w-4xl">{children}</div>
              </div>
              <SaveBarOutlet />
            </div>
          </div>
        </SaveBarProvider>
      </SettingsModalFrame>
    </SettingsShellContext.Provider>
  );
}
