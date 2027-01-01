'use client';

import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n/client';
import { MESSAGE_MAX_CHARS } from '@/lib/message-limits';
import { AutoTextarea, enterAddsLine } from './AutoTextarea';
import { CharacterCount } from './CharacterCount';

/** Edit a message in place: the composer's own kind of field. Enter saves, Escape cancels. */
export function MessageEditor({
  initial,
  busy,
  onSave,
  onCancel,
}: {
  initial: string;
  busy: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const trimmed = value.trim();
  const valid = trimmed.length > 0 && trimmed.length <= MESSAGE_MAX_CHARS;

  useEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollIntoView?.({ block: 'nearest' });
  }, []);

  function save() {
    if (valid && !busy) onSave(trimmed);
  }

  return (
    <div data-message-editor className="my-1">
      <div className="flex items-end rounded-xl border border-border-strong bg-surface-raised px-3 focus-within:border-primary">
        <AutoTextarea
          textareaRef={ref}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            } else if (event.key === 'Enter' && !event.shiftKey && !enterAddsLine()) {
              event.preventDefault();
              save();
            }
          }}
          aria-label={t('lobbyMain.chat.editLabel')}
          aria-keyshortcuts="Enter Escape"
          className="max-h-[40dvh] overflow-y-auto px-0 py-2.5"
        />
        <CharacterCount length={trimmed.length} className="pb-3 pl-2" />
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <button
          type="button"
          disabled={!valid || busy}
          onClick={save}
          className="h-8 rounded-lg bg-primary px-3 text-[13px] font-semibold text-on-primary transition-[filter] hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
        >
          {t('lobbyMain.chat.save')}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="h-8 rounded-lg px-3 text-[13px] font-medium text-text-secondary transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          {t('lobbyMain.chat.cancel')}
        </button>
        <span className="text-xs text-text-muted [@media(hover:none)]:hidden">{t('chat.edit.keys')}</span>
      </div>
    </div>
  );
}
