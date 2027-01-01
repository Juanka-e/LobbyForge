'use client';

import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type MutableRefObject } from 'react';

/**
 * A text field that grows with its text, up to the `max-h-*` its class
 * sets, then scrolls. The composer, the DM composer and the message editor
 * share it.
 */
export function AutoTextarea({
  textareaRef,
  className = '',
  ...props
}: ComponentPropsWithoutRef<'textarea'> & { textareaRef?: MutableRefObject<HTMLTextAreaElement | null> | ((element: HTMLTextAreaElement | null) => void);
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const fit = () => {
      element.style.height = 'auto';
      // 0 where nothing is laid out (tests, a hidden tab): keep the rows.
      if (element.scrollHeight > 0) element.style.height = `${element.scrollHeight}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [props.value]);

  return (
    <textarea
      rows={1}
      {...props}
      ref={(element) => {
        ref.current = element;
        if (typeof textareaRef === 'function') textareaRef(element);
        else if (textareaRef) textareaRef.current = element;
      }}
      className={`block w-full resize-none border-0 bg-transparent text-[15px] leading-[22px] text-text-primary outline-none placeholder:text-text-muted focus:ring-0 ${className}`}
    />
  );
}

/** On a touch screen Enter adds a line and the button sends: there is no Shift to hold. */
export function enterAddsLine(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(hover: none) and (pointer: coarse)').matches);
}
