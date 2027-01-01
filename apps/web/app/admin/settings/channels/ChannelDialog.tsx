'use client';

import { useId, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Select, TextArea, TextInput } from '@/components/ui/Controls';
import { Notice } from '@/components/ui/Page';
import { Modal, ModalCancelButton } from '@/components/Modal';
import EmailUnverifiedNotice, {
  handleEmailUnverified,
  useEmailRestriction,
} from '@/components/email-verification/EmailUnverifiedNotice';
import { useT } from '@/lib/i18n/client';
import type { Translator } from '@/lib/i18n/core';
import { adminRefusalText } from '@/lib/profile-action-errors';

export type ChannelType = 'text' | 'voice' | 'activity' | 'announcement' | 'stage';

export interface ChannelView {
  id: string;
  serverId: string;
  name: string;
  type: ChannelType;
  position: number;
  pluginId: string | null;
  topic: string | null;
  createdAt: string;
  /** The roles a private channel is for; empty for everyone. Absent in what the channels API answers. */
  visibleToRoleIds?: string[];
}

export interface RoleBrief {
  id: string;
  name: string;
  position: number;
}

export interface ApiChannelResponse {
  channels?: ChannelView[];
  channel?: ChannelView;
  error?: string;
}

export const CHANNEL_TYPE: Record<ChannelType, { labelKey: string; icon: string }> = {
  text: { labelKey: 'adminSettings.channels.type.text', icon: 'tag' },
  announcement: { labelKey: 'adminSettings.channels.type.announcement', icon: 'campaign' },
  activity: { labelKey: 'adminSettings.channels.type.activity', icon: 'sports_esports' },
  voice: { labelKey: 'adminSettings.channels.type.voice', icon: 'volume_up' },
  stage: { labelKey: 'adminSettings.channels.type.stage', icon: 'podium' },
};

/**
 * What a new channel can be. Stage and activity channels still show and can
 * be edited, but nothing sets them apart from voice and text, so they are
 * not offered.
 */
const CREATABLE: readonly ChannelType[] = ['text', 'announcement', 'voice'];
/** The lobby shows these as rooms; the rest in the text list (app/lobby/page.tsx). */
export const VOICE_TYPES: ReadonlySet<ChannelType> = new Set(['voice', 'stage']);
export const WEBHOOK_TYPES: ReadonlySet<ChannelType> = new Set(['text', 'announcement']);
const NAME_MAX = 64;
const TOPIC_MAX = 512;

const sameRoles = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** Changes a channel; what it throws is a sentence for the person. */
export async function patchChannel(
  t: Translator,
  base: string,
  channelId: string,
  body: Record<string, unknown>,
  failedKey: string
): Promise<void> {
  const response = await fetch(`${base}/${encodeURIComponent(channelId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as ApiChannelResponse;
  if (!response.ok || !data.channel) throw new Error(adminRefusalText(t, data, t(failedKey)));
}

/** One form for a new channel and for an existing one. */
export function ChannelDialog({
  base,
  channel,
  roles,
  onDone,
  onClose,
}: {
  /** `/api/servers/{id}/channels` */
  base: string;
  channel: ChannelView | null;
  roles: RoleBrief[];
  onDone: (messageKey: string, name: string, visibility: { id: string; visibleToRoleIds: string[] }) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const formId = useId();
  const [type, setType] = useState<ChannelType>(channel?.type ?? 'text');
  const [name, setName] = useState(channel?.name ?? '');
  const [topic, setTopic] = useState(channel?.topic ?? '');
  const savedRoles = channel?.visibleToRoleIds ?? [];
  const [roleIds, setRoleIds] = useState<string[]>(savedRoles);
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // EMAIL.md §4.2: creating channels needs a verified email in `required` mode.
  const emailLock = useEmailRestriction();
  const [emailRefused, setEmailRefused] = useState(false);
  const locked = !channel && (emailLock.restricted || emailRefused);

  async function submit() {
    const trimmed = name.trim();
    if (trimmed.length < 2) return setNameError(t('adminSettings.channels.nameTooShort'));
    setBusy(true);
    setError(null);
    try {
      if (channel) {
        await patchChannel(
          t,
          base,
          channel.id,
          {
            name: trimmed,
            topic: topic.trim() || null,
            ...(sameRoles(roleIds, savedRoles) ? {} : { visibleToRoleIds: roleIds }),
          },
          'adminSettings.channels.updateFailed'
        );
        await onDone('adminSettings.channels.updated', trimmed, { id: channel.id, visibleToRoleIds: roleIds });
        return;
      }
      const response = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed, type, topic: topic.trim() || undefined }),
      });
      const data = (await response.json().catch(() => ({}))) as ApiChannelResponse;
      if (handleEmailUnverified(response.status, data)) return setEmailRefused(true);
      if (!response.ok || !data.channel) throw new Error(adminRefusalText(t, data, t('adminSettings.channels.createFailed')));
      if (roleIds.length > 0) {
        await patchChannel(t, base, data.channel.id, { visibleToRoleIds: roleIds }, 'adminSettings.channels.createdNotPrivate');
      }
      await onDone('adminSettings.channels.created', trimmed, { id: data.channel.id, visibleToRoleIds: roleIds });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title={channel ? t('adminSettings.channels.editTitle', { name: channel.name }) : t('adminSettings.channels.createTitle')}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={busy} />
          <Button variant="primary" type="submit" form={formId} disabled={busy || locked} aria-busy={busy || undefined}>
            {channel
              ? busy
                ? t('adminSettings.common.saving')
                : t('common.save')
              : busy
                ? t('adminSettings.common.creating')
                : t('adminSettings.common.create')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field label={t('adminSettings.channels.nameLabel')} error={nameError}>
          {(ids) => (
            <TextInput
              {...ids}
              data-autofocus
              value={name}
              maxLength={NAME_MAX}
              autoComplete="off"
              placeholder={channel ? undefined : t('adminSettings.channels.namePlaceholder')}
              onChange={(event) => {
                setName(event.target.value);
                setNameError(null);
              }}
            />
          )}
        </Field>
        {channel ? null : (
          <Field label={t('adminSettings.channels.typeLabel')}>
            {(ids) => (
              <Select {...ids} value={type} onChange={(event) => setType(event.target.value as ChannelType)}>
                {CREATABLE.map((value) => (
                  <option key={value} value={value}>
                    {t(CHANNEL_TYPE[value].labelKey)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field
          label={t('adminSettings.channels.topicLabel')}
          trailing={topic.length > TOPIC_MAX - 100 ? `${topic.length}/${TOPIC_MAX}` : undefined}
        >
          {(ids) => (
            <TextArea {...ids} rows={2} value={topic} maxLength={TOPIC_MAX} onChange={(event) => setTopic(event.target.value)} />
          )}
        </Field>
        <RolePicker roles={roles} selected={roleIds} onChange={setRoleIds} />
        {locked ? <EmailUnverifiedNotice action="createChannel" /> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </form>
    </Modal>
  );
}

/** Everyone, or only the checked roles. */
function RolePicker({
  roles,
  selected,
  onChange,
}: {
  roles: RoleBrief[];
  selected: string[];
  onChange: (ids: string[]) => void;
}): ReactNode {
  const t = useT();
  return (
    <fieldset>
      <legend className="text-sm font-medium text-text-primary">{t('adminSettings.channels.visibleTo')}</legend>
      <p className="mt-0.5 text-[0.8125rem] leading-5 text-text-muted">
        {roles.length === 0
          ? t('adminSettings.channels.noRoles')
          : selected.length === 0
            ? t('adminSettings.channels.visibleToEveryone')
            : t('adminSettings.channels.visibleToRoles')}
      </p>
      {roles.length > 0 ? (
        <div className="mt-2 grid max-h-52 gap-x-4 overflow-y-auto sm:grid-cols-2">
          {roles.map((role) => (
            <Checkbox
              key={role.id}
              label={role.name}
              checked={selected.includes(role.id)}
              onChange={(checked) => onChange(checked ? [...selected, role.id] : selected.filter((id) => id !== role.id))}
            />
          ))}
        </div>
      ) : null}
    </fieldset>
  );
}
