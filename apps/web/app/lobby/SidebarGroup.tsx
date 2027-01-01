'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';

/**
 * A group in the lobby's sidebar: a heading that folds it, and room for
 * one action (a link for those who may manage it). Folding is remembered
 * per browser. Folded, `children(true)` decides what still shows — the
 * open channel, the unread ones — so nothing that needs you disappears.
 */
export function SidebarGroup({
  id,
  title,
  action,
  children,
}: {
  /** Names the group in storage; stable across languages. */
  id: string;
  title: string;
  action?: ReactNode;
  children: (collapsed: boolean) => ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const regionId = useId();
  const storageKey = `lf-sidebar-collapsed:${id}`;

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(storageKey) === '1');
    } catch {
      // No storage: open.
    }
  }, [storageKey]);

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      if (next) window.localStorage.setItem(storageKey, '1');
      else window.localStorage.removeItem(storageKey);
    } catch {
      // Applied for this visit only.
    }
  }

  return (
    <section>
      <div className="mb-0.5 flex items-center justify-between pr-1">
        <h3 className="min-w-0 flex-1 text-[12px]">
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!collapsed}
            aria-controls={regionId}
            className="flex h-7 w-full items-center gap-0.5 rounded-md text-left text-[12px] font-semibold text-text-secondary transition-colors hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          >
            <span
              className={`material-symbols-outlined text-[16px] transition-transform motion-reduce:transition-none ${collapsed ? '-rotate-90' : ''}`}
              aria-hidden
            >
              expand_more
            </span>
            <span className="truncate">{title}</span>
          </button>
        </h3>
        {action}
      </div>
      <div id={regionId}>{children(collapsed)}</div>
    </section>
  );
}
