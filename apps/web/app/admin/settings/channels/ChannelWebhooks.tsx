'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { useT } from '@/lib/i18n/client';
import type { Translator } from '@/lib/i18n/core';
import { timedOutRefusalKey } from '@/lib/profile-action-errors';
import { MAX_WEBHOOKS_PER_CHANNEL, WEBHOOK_NAME_MAX_LENGTH } from '@/lib/bots/catalog';
import {
  createChannelWebhook,
  deleteChannelWebhook,
  listChannelWebhooks,
  patchChannelWebhook,
  rotateChannelWebhook,
  type ChannelWebhook,
  type RequestFailure,
  type WebhookSecret,
} from '@/lib/bots/client-api';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field, Switch, TextInput } from '@/components/ui/Controls';
import { Badge, Hint, Notice as NoticeBox } from '@/components/ui/Page';
import { Dialog } from '../bots/ui';
import EmailUnverifiedNotice, {
  handleEmailUnverified,
  useEmailRestriction,
} from '@/components/email-verification/EmailUnverifiedNotice';

/**
 * Incoming webhooks of one text channel (BOT_API_V2 §5.1): an outside
 * service posts into the channel through a secret URL. The URL holds a
 * token that is stored hashed, so it is shown exactly once — after create
 * and after rotate — with a copy button; closing the dialog is the last
 * time anyone sees it. Every change needs MANAGE_CHANNELS (server-side).
 */

type Notice = { tone: 'success' | 'danger'; text: string } | null;
type Confirm = { kind: 'rotate' | 'delete'; webhook: ChannelWebhook } | null;

function failureText(t: Translator, failure: RequestFailure): string {
  // A timed-out channel manager changes no webhooks (lib/actor-timeout.ts).
  const timedOut = timedOutRefusalKey(failure);
  if (timedOut) return t(timedOut);
  switch (failure.code) {
    case 'network':
      return t('webhooks.error.network');
    case 'webhook_limit_reached':
      return t('webhooks.error.limit', { count: MAX_WEBHOOKS_PER_CHANNEL });
    case 'invalid_request':
      return t('webhooks.error.invalidName', { max: WEBHOOK_NAME_MAX_LENGTH });
    case 'invalid_channel':
      return t('webhooks.error.invalidChannel');
    default:
      break;
  }
  if (failure.status === 401) return t('webhooks.error.signIn');
  if (failure.status === 403) return t('webhooks.error.forbidden');
  if (failure.status === 404) return t('webhooks.error.notFound');
  if (failure.status === 429) return t('webhooks.error.rateLimited');
  return t('webhooks.error.generic', { status: failure.status });
}

function formatDate(t: Translator, iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString(t.locale, { dateStyle: 'medium', timeStyle: 'short' });
}

export function ChannelWebhooks({
  serverId,
  channel,
}: {
  serverId: string;
  channel: { id: string; name: string };
}) {
  const t = useT();
  const titleId = useId();
  const [webhooks, setWebhooks] = useState<ChannelWebhook[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [reveal, setReveal] = useState<WebhookSecret | null>(null);
  // EMAIL.md §4.2: creating webhooks (and their tokens) needs a verified email.
  const emailLock = useEmailRestriction();
  const [emailRefused, setEmailRefused] = useState(false);
  const createLocked = emailLock.restricted || emailRefused;

  const load = useCallback(() => {
    setLoadError(null);
    void listChannelWebhooks(serverId, channel.id).then((result) => {
      if (result.ok) setWebhooks(result.data);
      else setLoadError(failureText(t, result));
    });
  }, [serverId, channel.id, t]);

  useEffect(() => {
    load();
  }, [load]);

  const atLimit = (webhooks?.length ?? 0) >= MAX_WEBHOOKS_PER_CHANNEL;

  function upsert(webhook: ChannelWebhook) {
    setWebhooks((current) =>
      current?.some((w) => w.id === webhook.id)
        ? current.map((w) => (w.id === webhook.id ? webhook : w))
        : [...(current ?? []), webhook]
    );
  }

  async function create() {
    const trimmed = name.replace(/\s+/g, ' ').trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setNotice(null);
    const result = await createChannelWebhook(serverId, channel.id, trimmed);
    setBusy(false);
    if (!result.ok && handleEmailUnverified(result.status, result.body)) return setEmailRefused(true);
    if (!result.ok) return setNotice({ tone: 'danger', text: failureText(t, result) });
    upsert(result.data.webhook);
    setName('');
    setReveal(result.data);
  }

  async function toggle(webhook: ChannelWebhook, enabled: boolean) {
    setBusy(true);
    setNotice(null);
    const result = await patchChannelWebhook(serverId, channel.id, webhook.id, { enabled });
    setBusy(false);
    if (!result.ok) return setNotice({ tone: 'danger', text: failureText(t, result) });
    upsert(result.data);
    setNotice({
      tone: 'success',
      text: enabled ? t('webhooks.enabledNotice', { name: webhook.name }) : t('webhooks.disabledNotice', { name: webhook.name }),
    });
  }

  async function runConfirmed() {
    if (!confirm) return;
    const { kind, webhook } = confirm;
    setBusy(true);
    setNotice(null);
    if (kind === 'delete') {
      const result = await deleteChannelWebhook(serverId, channel.id, webhook.id);
      setBusy(false);
      setConfirm(null);
      if (!result.ok) return setNotice({ tone: 'danger', text: failureText(t, result) });
      setWebhooks((current) => current?.filter((w) => w.id !== webhook.id) ?? null);
      return setNotice({ tone: 'success', text: t('webhooks.deleted', { name: webhook.name }) });
    }
    const result = await rotateChannelWebhook(serverId, channel.id, webhook.id);
    setBusy(false);
    setConfirm(null);
    if (!result.ok && handleEmailUnverified(result.status, result.body)) return setEmailRefused(true);
    if (!result.ok) return setNotice({ tone: 'danger', text: failureText(t, result) });
    upsert(result.data.webhook);
    setReveal(result.data);
  }

  return (
    <section aria-labelledby={titleId} data-testid="channel-webhooks" className="mb-3 mt-3 border-l-2 border-border-strong pl-4 sm:ml-2.5">
      <h3 id={titleId} className="text-sm font-semibold text-text-primary">
        {t('webhooks.title')}
      </h3>
      <p className="mt-0.5 text-[0.8125rem] leading-5 text-text-muted">{t('webhooks.intro', { channel: channel.name })}</p>

      <form
        className="mt-4 flex max-w-xl items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Field label={t('webhooks.nameLabel')} className="flex-1">
          {(ids) => (
            <TextInput
              {...ids}
              value={name}
              maxLength={WEBHOOK_NAME_MAX_LENGTH}
              autoComplete="off"
              disabled={busy || atLimit || webhooks === null || createLocked}
              placeholder={t('webhooks.namePlaceholder')}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Button
          type="submit"
          variant="primary"
          disabled={busy || atLimit || webhooks === null || !name.trim() || createLocked}
        >
          {t('webhooks.create')}
        </Button>
      </form>
      {atLimit ? <Hint className="mt-1.5">{t('webhooks.error.limit', { count: MAX_WEBHOOKS_PER_CHANNEL })}</Hint> : null}
      {createLocked ? <EmailUnverifiedNotice action="createWebhook" className="mt-3" /> : null}

      {notice ? (
        <NoticeBox tone={notice.tone} className="mt-3">
          {notice.text}
        </NoticeBox>
      ) : null}
      {loadError ? (
        <NoticeBox tone="danger" className="mt-3">
          <span className="mr-3">{loadError}</span>
          <Button size="sm" onClick={load}>
            {t('webhooks.retry')}
          </Button>
        </NoticeBox>
      ) : null}
      {webhooks === null && !loadError ? <p className="mt-4 text-sm text-text-muted">{t('common.loading')}</p> : null}
      {webhooks && webhooks.length === 0 ? <p className="mt-4 text-sm text-text-muted">{t('webhooks.empty')}</p> : null}

      {webhooks && webhooks.length > 0 ? (
        <ul className="mt-4 divide-y divide-border-subtle" aria-label={t('webhooks.listLabel', { channel: channel.name })}>
          {webhooks.map((webhook) => (
            <li key={webhook.id} data-testid="channel-webhook" className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="break-words font-medium text-text-primary">{webhook.name}</span>
                  <Badge tone={webhook.enabled ? 'success' : 'neutral'}>
                    {webhook.enabled ? t('webhooks.status.enabled') : t('webhooks.status.disabled')}
                  </Badge>
                </p>
                <p className="mt-0.5 text-[0.8125rem] leading-5 text-text-muted">
                  {webhook.createdAt ? t('webhooks.createdAt', { date: formatDate(t, webhook.createdAt) ?? '' }) : null}
                  {webhook.createdBy?.name ? ` · ${t('webhooks.createdBy', { name: webhook.createdBy.name })}` : null}
                  {' · '}
                  {webhook.lastUsedAt
                    ? t('webhooks.lastUsed', { date: formatDate(t, webhook.lastUsedAt) ?? '' })
                    : t('webhooks.neverUsed')}
                </p>
              </div>
              <div className="flex flex-none items-center gap-2">
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm({ kind: 'rotate', webhook })}>
                  {t('webhooks.rotate')}
                </Button>
                <Button size="sm" variant="danger" disabled={busy} onClick={() => setConfirm({ kind: 'delete', webhook })}>
                  {t('webhooks.delete')}
                </Button>
                <span className="ml-1">
                  <Switch
                    checked={webhook.enabled}
                    disabled={busy}
                    label={t('webhooks.toggle', { name: webhook.name })}
                    onChange={(value) => void toggle(webhook, value)}
                  />
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {confirm ? (
        <ConfirmDialog
          title={
            confirm.kind === 'delete'
              ? t('webhooks.confirm.deleteTitle', { name: confirm.webhook.name })
              : t('webhooks.confirm.rotateTitle', { name: confirm.webhook.name })
          }
          confirmLabel={confirm.kind === 'delete' ? t('webhooks.confirm.deleteAction') : t('webhooks.confirm.rotateAction')}
          danger={confirm.kind === 'delete'}
          busy={busy}
          onConfirm={() => void runConfirmed()}
          onClose={() => setConfirm(null)}
        >
          {confirm.kind === 'delete'
            ? t('webhooks.confirm.deleteBody', { name: confirm.webhook.name })
            : t('webhooks.confirm.rotateBody', { name: confirm.webhook.name })}
        </ConfirmDialog>
      ) : null}

      {reveal ? <WebhookUrlDialog secret={reveal} onClose={() => setReveal(null)} /> : null}
    </section>
  );
}

/** The URL, once. Closing the dialog is the last time anyone sees it. */
function WebhookUrlDialog({ secret, onClose }: { secret: WebhookSecret; onClose: () => void }) {
  const t = useT();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(secret.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Dialog
      title={t('webhooks.reveal.title', { name: secret.webhook.name })}
      onClose={onClose}
      footer={
        <>
          <Button icon="content_copy" onClick={() => void copy()}>
            {copied ? t('webhooks.reveal.copied') : t('webhooks.reveal.copy')}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t('webhooks.reveal.done')}
          </Button>
        </>
      }
    >
      <p className="mb-4">{t('webhooks.reveal.body')}</p>
      <Field label={t('webhooks.reveal.label')}>
        {(ids) => (
          <TextInput
            {...ids}
            readOnly
            data-autofocus
            data-testid="webhook-url"
            value={secret.url}
            onFocus={(event) => event.currentTarget.select()}
            className="font-mono text-xs"
          />
        )}
      </Field>
      <NoticeBox tone="warning" className="mt-4">
        {t('webhooks.reveal.warning')}
      </NoticeBox>
      <p role="status" className="sr-only">
        {copied ? t('webhooks.reveal.copied') : ''}
      </p>
    </Dialog>
  );
}
