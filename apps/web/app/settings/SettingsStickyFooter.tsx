'use client';

import { SaveBar } from '@/components/ui/SaveBar';
import { useT } from '@/lib/i18n/client';
import type { Params } from '@/lib/i18n/core';

/**
 * What the save bar says. Pages keep a message KEY here rather than
 * translated text, so a status set inside an async handler needs no
 * translator and is resolved at render. `text` is for messages that
 * arrive already written — a server or browser error — shown as-is.
 * `tone: 'danger'` keeps the bar open with nothing to save.
 */
export type SettingsStatus = ({ key: string; params?: Params } | { text: string }) & { tone?: 'danger' | 'info' };

/** Shown while nothing is wrong and nothing changed: the bar stays closed. */
const QUIET_KEYS: ReadonlySet<string> = new Set(['settings.footer.ready', 'settings.footer.loading']);

/**
 * A settings page's save bar. It appears with the first change, says what
 * came of saving, and sits under the page in space of its own.
 */
export default function SettingsStickyFooter({
  status,
  dirty,
  busy = false,
  onSave,
  onDiscard,
  saveDisabled,
}: {
  status: SettingsStatus;
  dirty: boolean;
  busy?: boolean;
  onSave: () => void;
  /** Back to what is saved. */
  onDiscard?: () => void;
  saveDisabled?: boolean;
}) {
  const t = useT();
  const quiet = 'key' in status && QUIET_KEYS.has(status.key);
  const saved = 'key' in status && status.key === 'settings.footer.saved';
  const message =
    dirty && (quiet || saved)
      ? t('settings.footer.unsaved')
      : 'key' in status
        ? t(status.key, status.params)
        : status.text;
  const tone = status.tone === 'danger' || 'text' in status ? 'danger' : saved && !dirty ? 'success' : 'neutral';
  return (
    <SaveBar
      open={dirty || busy || !quiet}
      tone={busy ? 'neutral' : tone}
      message={message}
      busy={busy}
      canSave={!(saveDisabled ?? (busy || !dirty))}
      saveLabel={t('settings.footer.save')}
      savingLabel={t('settings.footer.saving')}
      resetLabel={t('settings.footer.discard')}
      onSave={onSave}
      onReset={onDiscard}
    />
  );
}
