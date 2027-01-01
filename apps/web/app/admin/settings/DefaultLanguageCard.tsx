'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Controls';
import { Hint, Notice, Section } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import type { DefaultLocaleAdminView } from '@/lib/i18n/instance-default';

/** The select's value for "nothing saved here". Not a locale code (codes never contain a colon). */
const NOT_SET = ':none';

/**
 * Admin → Overview → Default language (docs/TRANSLATING.md). Lists every
 * language installed on disk — a language added later appears here with
 * no code change — and says which step decides the default today: the
 * value saved here, LOBBYFORGE_DEFAULT_LOCALE, or English.
 * PUT /api/admin/default-locale saves it (instance owner only).
 */
export default function DefaultLanguageCard({ initial }: { initial: DefaultLocaleAdminView }) {
  const t = useT();
  const selectId = useId();
  const [view, setView] = useState(initial);
  const [draft, setDraft] = useState(initial.savedInstalled && initial.saved ? initial.saved : NOT_SET);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const savedValue = view.savedInstalled && view.saved ? view.saved : NOT_SET;
  const nameOf = (code: string | null) => view.locales.find((l) => l.code === code)?.name ?? code ?? '';

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/default-locale', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale: draft === NOT_SET ? null : draft }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const next = (await res.json()) as DefaultLocaleAdminView;
      setView(next);
      setDraft(next.savedInstalled && next.saved ? next.saved : NOT_SET);
      setMessage({ tone: 'ok', text: t('adminSettings.overview.language.saved') });
    } catch {
      setMessage({ tone: 'error', text: t('adminSettings.overview.language.saveFailed') });
    } finally {
      setBusy(false);
    }
  }

  const effective = nameOf(view.code);
  const sourceText =
    view.source === 'saved'
      ? t('adminSettings.overview.language.sourceSaved', { language: effective })
      : view.source === 'env'
        ? t('adminSettings.overview.language.sourceEnv', { language: effective, env: 'LOBBYFORGE_DEFAULT_LOCALE' })
        : t('adminSettings.overview.language.sourceFallback', { language: effective });

  return (
    <Section title={t('adminSettings.overview.language.title')} description={t('adminSettings.overview.language.description')}>
      <div className="flex max-w-xl flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-64">
          <label htmlFor={selectId} className="sr-only">
            {t('adminSettings.overview.language.label')}
          </label>
          <Select id={selectId} value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)}>
            <option value={NOT_SET}>{t('adminSettings.overview.language.notSet')}</option>
            {view.locales.map((locale) => (
              <option key={locale.code} value={locale.code} lang={locale.code}>
                {t('adminSettings.overview.language.option', {
                  name: locale.englishName && locale.englishName !== locale.name ? `${locale.name} (${locale.englishName})` : locale.name,
                  status: locale.status,
                })}
              </option>
            ))}
          </Select>
        </div>
        <Button variant="primary" disabled={busy || draft === savedValue} onClick={() => void save()}>
          {busy ? t('adminSettings.overview.language.saving') : t('adminSettings.overview.language.save')}
        </Button>
      </div>

      <p className="mt-2.5 text-[0.8125rem] leading-5 text-text-muted" data-testid="default-language-source">
        {sourceText}
      </p>
      {view.source === 'saved' && view.env && view.envInstalled && view.env !== view.code ? (
        <Hint>
          {t('adminSettings.overview.language.envOverridden', { env: 'LOBBYFORGE_DEFAULT_LOCALE', language: nameOf(view.env) })}
        </Hint>
      ) : null}
      {view.env && !view.envInstalled ? (
        <Notice tone="warning" className="mt-3">
          {t('adminSettings.overview.language.envUnknown', { env: 'LOBBYFORGE_DEFAULT_LOCALE', value: view.env })}
        </Notice>
      ) : null}
      {view.saved && !view.savedInstalled ? (
        <Notice tone="warning" className="mt-3">
          {t('adminSettings.overview.language.savedUnknown', { value: view.saved })}
        </Notice>
      ) : null}
      {message ? (
        <Notice tone={message.tone === 'error' ? 'danger' : 'success'} className="mt-3">
          {message.text}
        </Notice>
      ) : null}
    </Section>
  );
}
