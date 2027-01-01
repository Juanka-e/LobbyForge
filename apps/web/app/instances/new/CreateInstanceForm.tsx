'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { buttonOutline, buttonPrimary } from '@/app/(marketing)/_components/styles';
import { useT } from '@/lib/i18n/client';
import EmailUnverifiedNotice, {
  handleEmailUnverified,
  useEmailRestriction,
} from '@/components/email-verification/EmailUnverifiedNotice';

export default function CreateInstanceForm() {
  const t = useT();
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // EMAIL.md §4.2: creating a community needs a verified email in `required` mode.
  const emailLock = useEmailRestriction();
  const [emailRefused, setEmailRefused] = useState(false);
  const locked = emailLock.restricted || emailRefused;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    let response: Response;
    try {
      response = await fetch('/api/servers', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });
    } catch {
      setError(t('shell.profile.error.network'));
      setSaving(false);
      return;
    }
    const body = (await response.json().catch(() => ({}))) as { server?: { id: string } };
    if (handleEmailUnverified(response.status, body)) {
      setEmailRefused(true);
      setSaving(false);
      return;
    }
    if (!response.ok || !body.server) {
      setError(t('hub.instances.new.failed'));
      setSaving(false);
      return;
    }
    router.push(`/servers/${body.server.id}`);
  }

  return (
    <form onSubmit={submit} className="grid gap-5">
      <label className="grid gap-2 text-sm font-medium text-text-primary">
        {t('hub.instances.new.nameLabel')}
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          minLength={2}
          maxLength={80}
          required
          autoFocus
          className="h-12 w-full rounded-xl border border-border-strong bg-surface px-3.5 text-[15px] text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-primary focus:ring-1 focus:ring-primary"
          placeholder={t('hub.instances.new.namePlaceholder')}
        />
      </label>
      {locked ? <EmailUnverifiedNotice action="createServer" className="rounded-xl px-3.5 py-2.5" /> : null}
      {error ? (
        <p role="alert" className="rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-sm text-text-primary">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={saving || name.trim().length < 2 || locked}
          className={`${buttonPrimary} h-12 rounded-[14px] px-6 text-[15px] disabled:cursor-not-allowed disabled:opacity-60`}
        >
          {saving ? t('hub.instances.new.creating') : t('hub.instances.new.submit')}
        </button>
        {/* Back to the hub home, where the communities list lives. */}
        <Link href="/home" className={`${buttonOutline} h-12 rounded-[14px] px-6 text-[15px]`}>
          {t('common.cancel')}
        </Link>
      </div>
    </form>
  );
}
