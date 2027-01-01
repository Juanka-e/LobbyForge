'use client';

import { useState } from 'react';
import { useT } from '@/lib/i18n/client';
import { IconButton } from './Button';

/** A command to run on the server, with a copy button. */
export function CommandLine({ command }: { command: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard (an insecure origin): the text can still be selected.
    }
  }

  return (
    <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface py-1 pl-3 pr-1">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap py-1 font-mono text-[0.8125rem] text-text-primary">{command}</code>
      <IconButton icon={copied ? 'check' : 'content_copy'} label={copied ? t('common.copied') : t('common.copyCommand')} onClick={() => void copy()} />
    </div>
  );
}
