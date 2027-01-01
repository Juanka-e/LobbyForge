'use client';

import { useMemo, useState } from 'react';
import { Button, IconButton } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Badge, EmptyState, Notice, PageHeader, Section } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import { adminRefusalText } from '@/lib/profile-action-errors';
import {
  CHANNEL_TYPE,
  ChannelDialog,
  VOICE_TYPES,
  WEBHOOK_TYPES,
  patchChannel,
  type ApiChannelResponse,
  type ChannelView,
  type RoleBrief,
} from './ChannelDialog';
import { ChannelWebhooks } from './ChannelWebhooks';

export type { ChannelView, RoleBrief };

/** The neighbour a channel trades places with: the next one of its own group, as the lobby lists them. */
export function channelNeighbour(group: readonly ChannelView[], id: string, direction: -1 | 1): ChannelView | null {
  const index = group.findIndex((channel) => channel.id === id);
  return index < 0 ? null : (group[index + direction] ?? null);
}

/**
 * A fresh list with the roles we already know. The channels API does not
 * say who a channel is for; taking its answer as "everyone" would drop the
 * lock — and the next edit would then really open the channel to all.
 */
export function keepVisibility(next: readonly ChannelView[], known: readonly ChannelView[]): ChannelView[] {
  const roles = new Map(known.map((channel) => [channel.id, channel.visibleToRoleIds ?? []]));
  return next.map((channel) => ({ ...channel, visibleToRoleIds: channel.visibleToRoleIds ?? roles.get(channel.id) ?? [] }));
}

/** Community Settings → Channels. Every change needs MANAGE_CHANNELS (server-side). */
export default function ChannelsClient({
  serverId,
  initialChannels,
  roles,
  loadFailed = false,
}: {
  serverId: string;
  initialChannels: ChannelView[];
  roles: RoleBrief[];
  loadFailed?: boolean;
}) {
  const t = useT();
  const [channels, setChannels] = useState(initialChannels);
  const [dialog, setDialog] = useState<{ kind: 'create' } | { kind: 'edit' | 'delete'; channel: ChannelView } | null>(null);
  const [busy, setBusy] = useState(false);
  /** The text channel whose incoming webhooks are open. */
  const [webhooksId, setWebhooksId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const sorted = useMemo(
    () => [...channels].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
    [channels]
  );
  const text = sorted.filter((channel) => !VOICE_TYPES.has(channel.type));
  const voice = sorted.filter((channel) => VOICE_TYPES.has(channel.type));
  const base = `/api/servers/${encodeURIComponent(serverId)}/channels`;

  async function refresh(patch?: { id: string; visibleToRoleIds: string[] }) {
    const response = await fetch(base, { cache: 'no-store' });
    const data = (await response.json().catch(() => ({}))) as ApiChannelResponse;
    if (!response.ok || !data.channels) throw new Error(adminRefusalText(t, data, t('adminSettings.channels.reloadFailed')));
    const next = data.channels;
    setChannels((known) =>
      keepVisibility(next, known).map((channel) => (channel.id === patch?.id ? { ...channel, ...patch } : channel))
    );
  }

  async function move(channel: ChannelView, direction: -1 | 1) {
    const target = channelNeighbour(VOICE_TYPES.has(channel.type) ? voice : text, channel.id, direction);
    if (!target || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await patchChannel(t, base, channel.id, { position: target.position }, 'adminSettings.channels.reorderFailed');
      await refresh();
    } catch (err) {
      setMessage({ tone: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function remove(channel: ChannelView) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`${base}/${encodeURIComponent(channel.id)}`, { method: 'DELETE' });
      const data = (await response.json().catch(() => ({}))) as ApiChannelResponse;
      if (!response.ok) throw new Error(adminRefusalText(t, data, t('adminSettings.channels.deleteFailed')));
      await refresh();
      setMessage({ tone: 'success', text: t('adminSettings.channels.deleted', { name: channel.name }) });
    } catch (err) {
      setMessage({ tone: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
      setDialog(null);
    }
  }

  const list = (group: ChannelView[]) => (
    <ul className="-mx-2 divide-y divide-border-subtle">
      {group.map((channel, index) => (
        <li key={channel.id} className="px-2 py-2">
          <div className="flex flex-wrap items-center gap-x-3">
            <span className="material-symbols-outlined flex-none text-[20px] text-text-muted" aria-hidden>
              {CHANNEL_TYPE[channel.type].icon}
            </span>
            <div className="min-w-0 flex-1 basis-44">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 break-words text-sm font-medium text-text-primary">{channel.name}</span>
                {channel.type !== 'text' && channel.type !== 'voice' ? <Badge>{t(CHANNEL_TYPE[channel.type].labelKey)}</Badge> : null}
                {channel.visibleToRoleIds?.length ? (
                  <Badge icon="lock">{t('adminSettings.channels.restricted', { count: channel.visibleToRoleIds.length })}</Badge>
                ) : null}
              </p>
              {channel.topic ? <p className="truncate text-[0.8125rem] leading-5 text-text-muted">{channel.topic}</p> : null}
            </div>
            <div className="ml-auto flex flex-none items-center">
                <IconButton
                  icon="keyboard_arrow_up"
                  label={t('adminSettings.channels.moveUp', { name: channel.name })}
                  disabled={index === 0 || busy}
                  onClick={() => void move(channel, -1)}
                />
                <IconButton
                  icon="keyboard_arrow_down"
                  label={t('adminSettings.channels.moveDown', { name: channel.name })}
                  disabled={index === group.length - 1 || busy}
                  onClick={() => void move(channel, 1)}
                />
              {WEBHOOK_TYPES.has(channel.type) ? (
                <IconButton
                  icon="webhook"
                  label={t('webhooks.open', { channel: channel.name })}
                  pressed={webhooksId === channel.id}
                  aria-expanded={webhooksId === channel.id}
                  onClick={() => setWebhooksId((current) => (current === channel.id ? null : channel.id))}
                />
              ) : null}
              <IconButton
                icon="edit"
                label={t('adminSettings.channels.edit', { name: channel.name })}
                disabled={busy}
                onClick={() => setDialog({ kind: 'edit', channel })}
              />
              <IconButton
                icon="delete"
                danger
                label={t('adminSettings.channels.delete', { name: channel.name })}
                disabled={busy}
                onClick={() => setDialog({ kind: 'delete', channel })}
              />
            </div>
          </div>
          {webhooksId === channel.id ? (
            <ChannelWebhooks serverId={serverId} channel={{ id: channel.id, name: channel.name }} />
          ) : null}
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <PageHeader
        title={t('adminSettings.channels.title')}
        description={t('adminSettings.channels.subtitle')}
        actions={
          <Button variant="primary" size="sm" icon="add" onClick={() => setDialog({ kind: 'create' })}>
            {t('adminSettings.channels.createTitle')}
          </Button>
        }
      />
      {loadFailed ? (
        <Notice tone="danger" className="mb-6">
          {t('adminSettings.channels.loadError')}
        </Notice>
      ) : null}
      {message ? (
        <Notice tone={message.tone} className="mb-6">
          {message.text}
        </Notice>
      ) : null}

      <Section title={t('adminSettings.channels.group.text')}>
        {text.length > 0 ? list(text) : <EmptyState icon="tag" title={t('adminSettings.channels.emptyText')} />}
      </Section>
      <Section title={t('adminSettings.channels.group.voice')}>
        {voice.length > 0 ? list(voice) : <EmptyState icon="volume_up" title={t('adminSettings.channels.emptyVoice')} />}
      </Section>

      {dialog?.kind === 'create' || dialog?.kind === 'edit' ? (
        <ChannelDialog
          key={dialog.kind === 'edit' ? dialog.channel.id : 'new'}
          base={base}
          channel={dialog.kind === 'edit' ? dialog.channel : null}
          roles={roles}
          onDone={async (key, name, visibility) => {
            await refresh(visibility);
            setDialog(null);
            setMessage({ tone: 'success', text: t(key, { name }) });
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <ConfirmDialog
          title={t('adminSettings.channels.confirmDelete', { name: dialog.channel.name })}
          confirmLabel={t('adminSettings.channels.confirmDeleteAction')}
          busy={busy}
          onConfirm={() => void remove(dialog.channel)}
          onClose={() => setDialog(null)}
        >
          {t(VOICE_TYPES.has(dialog.channel.type) ? 'adminSettings.channels.confirmDeleteVoice' : 'adminSettings.channels.confirmDeleteText')}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
