'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Where a page's save bar is drawn: below the scrolling region, in space
 * of its own, so it can never cover the setting being changed. The
 * settings shell renders `SaveBarOutlet`; `SaveBarPortal` puts a page's
 * bar in it. Without a shell around it (a test) the bar renders in place.
 */
const SlotContext = createContext<{ node: HTMLElement | null; setNode: (node: HTMLElement | null) => void } | null>(null);

export function SaveBarProvider({ children }: { children: ReactNode }) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  return <SlotContext.Provider value={{ node, setNode }}>{children}</SlotContext.Provider>;
}

export function SaveBarOutlet() {
  const slot = useContext(SlotContext);
  return <div ref={slot?.setNode} className="flex-none" />;
}

export function SaveBarPortal({ children }: { children: ReactNode }) {
  const slot = useContext(SlotContext);
  if (!slot) return <>{children}</>;
  return slot.node ? createPortal(children, slot.node) : null;
}
