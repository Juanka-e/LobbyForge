'use client';

import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/lib/i18n/client';
import { inlineText, parseChat, type Block, type Inline } from '@/lib/chat/format';
import { isEmojiOnly } from '@/lib/chat/emoji';
import type { StoredMention } from '@/lib/mentions';
import { ProfileTrigger } from '../ProfileCardProvider';

/**
 * A message's text, formatted (lib/chat/format.ts). Builds React elements
 * only; nothing here sets HTML. Each member the message names is a chip
 * that opens their profile card (docs/PROFILES.md "Mentions"); `@everyone`
 * and `@here` are marked but name nobody.
 */
export const MessageContent = memo(function MessageContent({
  text,
  mentions,
  edited = false,
}: {
  text: string;
  mentions?: StoredMention[];
  edited?: boolean;
}) {
  const t = useT();
  const large = useMemo(() => isEmojiOnly(text), [text]);
  const blocks = useMemo(() => (large ? [] : parseChat(text, mentions ?? [])), [large, text, mentions]);
  const note = edited ? <span className="ml-1 select-none text-[11px] text-text-muted">{t('chat.edited')}</span> : null;

  if (large) {
    return (
      <p data-large-emoji className="whitespace-pre-wrap break-words text-[40px] leading-[48px] text-text-primary">
        {text}
        {note}
      </p>
    );
  }
  return (
    <div className="space-y-1 text-[15px] leading-[22px] text-text-primary">
      <Blocks blocks={blocks} note={note} />
    </div>
  );
});

function Blocks({ blocks, note = null }: { blocks: Block[]; note?: React.ReactNode }) {
  // "(edited)" follows the last words; after a block it gets its own line.
  const inText = blocks[blocks.length - 1]?.type === 'text';
  return (
    <>
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'text':
            return (
              <p key={index} className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                <Inlines nodes={block.children} />
                {index === blocks.length - 1 ? note : null}
              </p>
            );
          case 'code':
            return <CodeBlock key={index} lang={block.lang} text={block.text} />;
          case 'quote':
            return (
              <blockquote key={index} className="space-y-1 border-l-[3px] border-border-strong pl-3 text-text-secondary">
                <Blocks blocks={block.blocks} />
              </blockquote>
            );
          case 'list': {
            const List = block.ordered ? 'ol' : 'ul';
            return (
              <List
                key={index}
                {...(block.ordered ? { start: block.start } : {})}
                className={`space-y-0.5 pl-6 marker:text-text-muted ${block.ordered ? 'list-decimal' : 'list-disc'}`}
              >
                {block.items.map((item, i) => (
                  <li
                    key={i}
                    className={`break-words pl-0.5 [overflow-wrap:anywhere] ${item.depth === 1 ? 'ml-5' : item.depth === 2 ? 'ml-10' : ''}`}
                  >
                    <Inlines nodes={item.children} />
                  </li>
                ))}
              </List>
            );
          }
        }
      })}
      {note && !inText ? <p>{note}</p> : null}
    </>
  );
}

function Inlines({ nodes }: { nodes: Inline[] }) {
  const t = useT();
  return (
    <>
      {nodes.map((node, index) => {
        switch (node.type) {
          case 'text':
            return <Fragment key={index}>{node.text}</Fragment>;
          case 'strong':
            return <strong key={index} className="font-semibold"><Inlines nodes={node.children} /></strong>;
          case 'em':
            return <em key={index}><Inlines nodes={node.children} /></em>;
          case 'del':
            return <del key={index}><Inlines nodes={node.children} /></del>;
          case 'spoiler':
            return <Spoiler key={index} nodes={node.children} />;
          case 'code':
            return (
              <code key={index} className="rounded bg-surface-container px-1 py-0.5 font-mono text-[13px]">
                {node.text}
              </code>
            );
          case 'link':
            return (
              <a
                key={index}
                href={node.href}
                target="_blank"
                rel="noopener noreferrer nofollow"
                // A masked link says where it really goes.
                title={node.masked ? t('chat.link.goesTo', { host: node.host }) : node.host}
                className="rounded-sm text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              >
                {node.text}
              </a>
            );
          case 'mass':
            return (
              <span key={index} className="rounded bg-ember/15 px-0.5 font-medium text-text-primary" data-mass-mention>
                {node.text}
              </span>
            );
          case 'mention':
            return (
              <ProfileTrigger
                key={index}
                userId={node.userId}
                seed={{ displayName: node.text.slice(1) }}
                label={t('lobbyMain.chat.mentionLabel', { name: node.text.slice(1) })}
                className="rounded bg-primary/15 px-0.5 font-medium text-primary transition-colors hover:bg-primary/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                testId="chat-mention"
              >
                {node.text}
              </ProfileTrigger>
            );
        }
      })}
    </>
  );
}

/** Hidden until pressed: covered on screen, and not read out by a screen reader either. */
function Spoiler({ nodes }: { nodes: Inline[] }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const shownRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    // The button that had focus is gone; what it uncovered takes it.
    if (shown) shownRef.current?.focus({ preventScroll: true });
  }, [shown]);
  if (shown) {
    return (
      <span ref={shownRef} tabIndex={-1} data-spoiler="shown" className="rounded bg-surface-container px-0.5 outline-none">
        <Inlines nodes={nodes} />
      </span>
    );
  }
  return (
    <button
      type="button"
      data-spoiler="hidden"
      aria-label={t('chat.spoiler.reveal')}
      title={t('chat.spoiler.reveal')}
      onClick={() => setShown(true)}
      className="inline max-w-full rounded bg-border-strong px-0.5 text-left transition-colors hover:bg-text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
    >
      <span aria-hidden className="invisible whitespace-pre-wrap">{inlineText(nodes, true)}</span>
    </button>
  );
}

function CodeBlock({ lang, text }: { lang: string | null; text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="flex max-w-[720px] items-start overflow-hidden rounded-lg border border-border-subtle bg-surface-dim">
      <pre
        // Long lines scroll sideways; the region takes focus so a keyboard can scroll it.
        tabIndex={0}
        aria-label={lang ? t('chat.code.labelLang', { lang }) : t('chat.code.label')}
        className="min-w-0 flex-1 overflow-x-auto p-3 font-mono text-[13px] leading-5 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
      >
        <code>{text}</code>
      </pre>
      <button
        type="button"
        onClick={() => void copyText(text).then(setCopied)}
        aria-label={copied ? t('chat.copied') : t('chat.code.copy')}
        title={copied ? t('chat.copied') : t('chat.code.copy')}
        className="m-1.5 grid size-8 flex-none place-items-center rounded-md text-text-muted transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span className="material-symbols-outlined text-[18px]" aria-hidden>{copied ? 'check' : 'content_copy'}</span>
      </button>
    </div>
  );
}

/** False when the browser refuses (no permission, an insecure origin). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
