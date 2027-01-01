'use client';

import { useId, useRef, useState } from 'react';
import { Modal } from '@/components/Modal';
import { Button } from '@/components/ui/Button';
import { FOCUS_RING, hintClass, labelClass, textareaClass } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import type { ExternalProvider } from './bot-protection-model';

/** The privacy-notice paragraphs in one language, from that language's catalogue. */
export interface PrivacyNoticeSet {
  code: string;
  /** The language's own name ("English", "Türkçe"). */
  name: string;
  altcha: string;
  turnstile: string;
  recaptcha: string;
}

const COMPANY: Record<ExternalProvider, string> = { turnstile: 'Cloudflare', recaptcha: 'Google' };
const PRODUCT: Record<ExternalProvider, string> = { turnstile: 'Cloudflare Turnstile', recaptcha: 'Google reCAPTCHA' };

/**
 * Picking an external provider moves visitor data to a third party; this
 * says so before the choice sticks, and hands the admin a ready paragraph
 * for their privacy notice in every language the instance ships complete
 * (a community's visitors may read another language than its admin).
 */
export function PrivacyNoticeDialog({
  provider,
  notices,
  onConfirm,
  onCancel,
}: {
  provider: ExternalProvider;
  notices: PrivacyNoticeSet[];
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const baseId = useId();
  const initial = Math.max(0, notices.findIndex((notice) => notice.code === t.locale));
  const [active, setActive] = useState(initial);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState<string | null>(null);
  const areas = useRef(new Map<string, HTMLTextAreaElement>());
  const notice = notices[active] ?? notices[0];

  async function copy(id: string, text: string) {
    setCopied(null);
    setCopyFailed(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
    } catch {
      // No clipboard permission: select it so Ctrl+C / long-press works.
      const area = areas.current.get(id);
      area?.focus();
      area?.select();
      setCopyFailed(id);
    }
  }

  // A render helper, not a component: the textarea must keep its node (and selection) across renders.
  function copyBlock(id: string, label: string, text: string, rows: number) {
    const fieldId = `${baseId}-${id}`;
    return (
      <div key={fieldId} className="grid gap-2">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={fieldId} className={labelClass}>
            {label}
          </label>
          <Button size="sm" icon={copied === id ? 'check' : 'content_copy'} onClick={() => void copy(id, text)}>
            {copied === id ? t('adminSettings.botProtection.privacy.copied') : t('adminSettings.botProtection.privacy.copy')}
          </Button>
        </div>
        <textarea
          id={fieldId}
          ref={(node) => {
            if (node) areas.current.set(id, node);
            else areas.current.delete(id);
          }}
          readOnly
          rows={rows}
          value={text}
          lang={notice?.code}
          className={textareaClass}
        />
        <p className={hintClass} aria-live="polite">
          {copyFailed === id ? t('adminSettings.botProtection.privacy.copyFailed') : null}
        </p>
      </div>
    );
  }

  return (
    <Modal
      open
      onClose={onCancel}
      size="xl"
      disableBackdropClose
      title={t('adminSettings.botProtection.privacy.title', { provider: PRODUCT[provider] })}
      footer={
        <>
          <Button onClick={onCancel} data-autofocus>
            {t('adminSettings.botProtection.privacy.cancel')}
          </Button>
          <Button variant="primary" onClick={onConfirm}>
            {t('adminSettings.botProtection.privacy.confirm', { provider: PRODUCT[provider] })}
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        <p className="text-pretty text-sm leading-6 text-text-secondary">
          {t('adminSettings.botProtection.privacy.body', { provider: PRODUCT[provider], company: COMPANY[provider] })}
        </p>

        {notices.length > 1 ? (
          <div role="tablist" aria-label={t('adminSettings.botProtection.privacy.languages')} className="flex flex-wrap gap-1">
            {notices.map((set, index) => (
              <button
                key={set.code}
                type="button"
                role="tab"
                id={`${baseId}-tab-${set.code}`}
                aria-selected={index === active}
                aria-controls={`${baseId}-panel`}
                tabIndex={index === active ? 0 : -1}
                onClick={() => setActive(index)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
                  event.preventDefault();
                  const next = (index + (event.key === 'ArrowRight' ? 1 : notices.length - 1)) % notices.length;
                  setActive(next);
                  document.getElementById(`${baseId}-tab-${notices[next]?.code}`)?.focus();
                }}
                className={`h-8 rounded-lg px-3 text-sm font-medium transition-colors duration-150 ${FOCUS_RING} ${
                  index === active
                    ? 'bg-surface-container-high text-text-primary'
                    : 'text-text-secondary hover:bg-surface-container hover:text-text-primary'
                }`}
              >
                {set.name}
              </button>
            ))}
          </div>
        ) : null}

        {notice ? (
          <div
            id={`${baseId}-panel`}
            role={notices.length > 1 ? 'tabpanel' : undefined}
            aria-labelledby={notices.length > 1 ? `${baseId}-tab-${notice.code}` : undefined}
            className="grid gap-4"
          >
            {copyBlock(`${notice.code}-${provider}`, t('adminSettings.botProtection.privacy.noticeHeading'), notice[provider], 9)}
            {copyBlock(`${notice.code}-altcha`, t('adminSettings.botProtection.privacy.altchaHeading'), notice.altcha, 2)}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
