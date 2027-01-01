'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field, TextArea } from '@/components/ui/Controls';
import { Badge, Notice, Section, type Tone } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';

/**
 * Closes the app for everyone but the administrators (`/api/admin/maintenance`).
 * An update needs it on; until now only the API could turn it on.
 */
export default function MaintenanceCard({ initialEnabled, initialMessage }: { initialEnabled: boolean; initialMessage: string | null }) {
  const t = useT();
  const router = useRouter();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [savedMessage, setSavedMessage] = useState(initialMessage ?? '');
  const [message, setMessage] = useState(initialMessage ?? '');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState<{ tone: Tone; text: string } | null>(null);

  async function save(next: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/maintenance', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next, message: message.trim() || null }),
      });
      if (!response.ok) throw new Error(String(response.status));
      setEnabled(next);
      setSavedMessage(message.trim());
      setNotice({
        tone: 'success',
        text: t(next === enabled ? 'admin.updates.maintenance.messageSaved' : next ? 'admin.updates.maintenance.turnedOn' : 'admin.updates.maintenance.turnedOff'),
      });
      // The update controls below depend on it.
      router.refresh();
    } catch {
      setNotice({ tone: 'danger', text: t('admin.updates.maintenance.failed') });
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  return (
    <Section
      title={
        <span className="flex items-center gap-2">
          {t('admin.updates.maintenanceTitle')}
          {enabled ? <Badge tone="warning">{t('admin.updates.maintenance.on')}</Badge> : null}
        </span>
      }
      description={t('admin.updates.maintenance.description')}
    >
      <Field label={t('admin.updates.maintenance.message')} hint={t('admin.updates.maintenance.messageHint')} className="max-w-2xl">
        {(ids) => <TextArea {...ids} rows={2} maxLength={500} value={message} onChange={(event) => setMessage(event.target.value)} disabled={busy} />}
      </Field>
      <div className="mt-4 flex flex-wrap gap-2">
        {enabled ? (
          <>
            <Button variant="primary" onClick={() => void save(false)} disabled={busy}>
              {t('admin.updates.maintenance.turnOff')}
            </Button>
            <Button onClick={() => void save(true)} disabled={busy || message.trim() === savedMessage}>
              {t('admin.updates.maintenance.saveMessage')}
            </Button>
          </>
        ) : (
          <Button onClick={() => setAsking(true)} disabled={busy}>
            {t('admin.updates.maintenance.turnOn')}
          </Button>
        )}
      </div>
      {notice ? (
        <Notice tone={notice.tone} role={notice.tone === 'danger' ? 'alert' : 'status'} className="mt-4">
          {notice.text}
        </Notice>
      ) : null}
      {asking ? (
        <ConfirmDialog
          title={t('admin.updates.maintenance.confirmTitle')}
          confirmLabel={t('admin.updates.maintenance.turnOn')}
          busy={busy}
          onConfirm={() => void save(true)}
          onClose={() => setAsking(false)}
        >
          {t('admin.updates.maintenance.confirmBody')}
        </ConfirmDialog>
      ) : null}
    </Section>
  );
}
