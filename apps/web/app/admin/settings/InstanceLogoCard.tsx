'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Notice, Section } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';

const MAX_BYTES = 2 * 1024 * 1024;
const MIN_SIDE = 64;
const MAX_SIDE = 1024;

/** The picture's own size, or null when the browser cannot read it. */
function sizeOf(dataUrl: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}

/**
 * Instance logo management (Admin → Overview): upload / preview / remove.
 * POST /api/admin/instance-logo validates content-sniffed format
 * (GIF included) and dimensions (min 64×64, max 1024, 2 MB); the same
 * limits are checked here first, to say what is wrong in the page language.
 */
export default function InstanceLogoCard({ initialLogoUrl }: { initialLogoUrl: string | null }) {
  const t = useT();
  const [logoUrl, setLogoUrl] = useState(initialLogoUrl);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; key: string } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const fail = (key: string) => setMessage({ tone: 'danger', key });

  async function save(dataUrl: string | null) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/instance-logo', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { instanceLogoUrl?: string | null };
      setLogoUrl(body.instanceLogoUrl ?? null);
      setMessage({ tone: 'success', key: dataUrl ? 'adminSettings.overview.logo.updated' : 'adminSettings.overview.logo.removed' });
    } catch {
      fail('adminSettings.overview.logo.saveFailed');
    } finally {
      setBusy(false);
    }
  }

  async function pick(file: File) {
    setMessage(null);
    if (file.size > MAX_BYTES) return fail('adminSettings.overview.logo.tooLarge');
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    const size = dataUrl ? await sizeOf(dataUrl) : null;
    if (!dataUrl || !size) return fail('adminSettings.overview.logo.readFailed');
    if (Math.min(size.width, size.height) < MIN_SIDE || Math.max(size.width, size.height) > MAX_SIDE) {
      return fail('adminSettings.overview.logo.badSize');
    }
    await save(dataUrl);
  }

  return (
    <Section title={t('adminSettings.overview.logo.title')} description={t('adminSettings.overview.logo.description')}>
      <div className="flex flex-wrap items-center gap-4">
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- data URL
          <img src={logoUrl} alt={t('adminSettings.overview.logo.title')} className="size-16 rounded-xl object-cover" />
        ) : (
          <div className="grid size-16 place-items-center rounded-xl bg-surface-container">
            <span className="material-symbols-outlined text-[28px] text-text-muted" aria-hidden>
              image
            </span>
          </div>
        )}
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
              {logoUrl ? t('adminSettings.overview.logo.replace') : t('adminSettings.overview.logo.upload')}
            </Button>
            {logoUrl ? (
              <Button size="sm" variant="danger" disabled={busy} onClick={() => void save(null)}>
                {t('adminSettings.overview.logo.remove')}
              </Button>
            ) : null}
          </div>
          <p className="mt-1.5 text-[0.8125rem] leading-5 text-text-muted">{t('adminSettings.overview.logo.formats')}</p>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void pick(file);
          }}
        />
      </div>
      {message ? (
        <Notice tone={message.tone} className="mt-4">
          {t(message.key)}
        </Notice>
      ) : null}
    </Section>
  );
}
