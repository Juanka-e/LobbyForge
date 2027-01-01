'use client';

import { useId, useState } from 'react';
import SettingsStickyFooter, { type SettingsStatus } from '@/app/settings/SettingsStickyFooter';
import { Select, SwitchRow, TextInput } from '@/components/ui/Controls';
import { Notice, PageHeader, Row, Rows, Section } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import { adminRefusalText } from '@/lib/profile-action-errors';

export interface VoiceSettingsView {
  serverId: string;
  defaultUserLimit: number | null;
  requirePushToTalk: boolean;
  startMuted: boolean;
  allowCamera: boolean;
  allowScreenShare: boolean;
  maxCameraUsersPerRoom: number | null;
  maxScreenShareUsersPerRoom: number | null;
  maxScreenShareHeight: number;
  maxScreenShareFps: number;
  updatedAt: string;
}

const HEIGHTS = [480, 720, 1080, 1440, 2160] as const;
const FRAME_RATES = [15, 30, 60] as const;
const READY: SettingsStatus = { key: 'settings.footer.ready' };

/** Community Settings → Voice & media: the rules every voice room follows (enforced when someone joins one). */
export default function VoiceMediaClient({ serverId, initial }: { serverId: string; initial: VoiceSettingsView | null }) {
  const t = useT();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<SettingsStatus>(READY);

  if (!draft || !saved) {
    return (
      <>
        <PageHeader title={t('adminSettings.voiceMedia.title')} />
        <Notice tone="danger">{t('adminSettings.voiceMedia.loadError')}</Notice>
      </>
    );
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const change = (patch: Partial<VoiceSettingsView>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setStatus(READY);
  };

  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    try {
      const { serverId: _server, updatedAt: _updated, ...body } = draft;
      const response = await fetch(`/api/servers/${encodeURIComponent(serverId)}/voice-settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as { settings?: VoiceSettingsView; error?: string };
      if (!response.ok || !data.settings) {
        setStatus({ text: adminRefusalText(t, data, t('adminSettings.voiceMedia.saveFailed')) });
        return;
      }
      setSaved(data.settings);
      setDraft(data.settings);
      setStatus({ key: 'settings.footer.saved' });
    } catch {
      setStatus({ key: 'adminSettings.voiceMedia.saveFailed', tone: 'danger' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader title={t('adminSettings.voiceMedia.title')} description={t('adminSettings.voiceMedia.subtitle')} />

      <Section title={t('adminSettings.voiceMedia.defaults.title')}>
        <Rows>
          <LimitRow
            label={t('adminSettings.voiceMedia.userLimit.label')}
            hint={t('adminSettings.voiceMedia.userLimit.description')}
            value={draft.defaultUserLimit}
            max={500}
            onChange={(defaultUserLimit) => change({ defaultUserLimit })}
          />
          <SwitchRow
            label={t('adminSettings.voiceMedia.pushToTalk.label')}
            hint={t('adminSettings.voiceMedia.pushToTalk.description')}
            checked={draft.requirePushToTalk}
            onChange={(requirePushToTalk) => change({ requirePushToTalk })}
          />
          <SwitchRow
            label={t('adminSettings.voiceMedia.startMuted.label')}
            hint={t('adminSettings.voiceMedia.startMuted.description')}
            checked={draft.startMuted}
            onChange={(startMuted) => change({ startMuted })}
          />
        </Rows>
      </Section>

      <Section title={t('adminSettings.voiceMedia.camera.title')}>
        <Rows>
          <SwitchRow
            label={t('adminSettings.voiceMedia.allowCamera.label')}
            hint={t('adminSettings.voiceMedia.allowCamera.description')}
            checked={draft.allowCamera}
            onChange={(allowCamera) => change({ allowCamera })}
          />
          <LimitRow
            label={t('adminSettings.voiceMedia.maxCameraUsers')}
            hint={t('adminSettings.voiceMedia.maxCameraUsersHint')}
            value={draft.maxCameraUsersPerRoom}
            max={100}
            disabled={!draft.allowCamera}
            onChange={(maxCameraUsersPerRoom) => change({ maxCameraUsersPerRoom })}
          />
        </Rows>
      </Section>

      <Section title={t('adminSettings.voiceMedia.screen.title')}>
        <Rows>
          <SwitchRow
            label={t('adminSettings.voiceMedia.allowScreenShare.label')}
            hint={t('adminSettings.voiceMedia.allowScreenShare.description')}
            checked={draft.allowScreenShare}
            onChange={(allowScreenShare) => change({ allowScreenShare })}
          />
          <LimitRow
            label={t('adminSettings.voiceMedia.maxScreenShareUsers')}
            hint={t('adminSettings.voiceMedia.maxScreenShareUsersHint')}
            value={draft.maxScreenShareUsersPerRoom}
            max={100}
            disabled={!draft.allowScreenShare}
            onChange={(maxScreenShareUsersPerRoom) => change({ maxScreenShareUsersPerRoom })}
          />
          <SelectRow
            label={t('adminSettings.voiceMedia.resolution.label')}
            hint={t('adminSettings.voiceMedia.resolution.description')}
            value={draft.maxScreenShareHeight}
            options={HEIGHTS.map((height) => ({ value: height, label: height === 2160 ? '4K (2160p)' : `${height}p` }))}
            disabled={!draft.allowScreenShare}
            onChange={(maxScreenShareHeight) => change({ maxScreenShareHeight })}
          />
          <SelectRow
            label={t('adminSettings.voiceMedia.frameRate.label')}
            hint={t('adminSettings.voiceMedia.frameRate.description')}
            value={draft.maxScreenShareFps}
            options={FRAME_RATES.map((fps) => ({ value: fps, label: t('adminSettings.voiceMedia.fps', { count: fps }) }))}
            disabled={!draft.allowScreenShare}
            onChange={(maxScreenShareFps) => change({ maxScreenShareFps })}
          />
        </Rows>
      </Section>

      <SettingsStickyFooter
        status={status}
        dirty={dirty}
        busy={saving}
        onSave={() => void save()}
        onDiscard={() => {
          setDraft(saved);
          setStatus(READY);
        }}
      />
    </>
  );
}

/** How many people, or empty for no limit. */
function LimitRow({
  label,
  hint,
  value,
  max,
  disabled = false,
  onChange,
}: {
  label: string;
  hint: string;
  value: number | null;
  max: number;
  disabled?: boolean;
  onChange: (value: number | null) => void;
}) {
  const t = useT();
  const id = useId();
  return (
    <Row
      label={label}
      hint={hint}
      labelFor={id}
      hintId={`${id}-hint`}
      disabled={disabled}
      control={
        <TextInput
          id={id}
          type="number"
          inputMode="numeric"
          min={1}
          max={max}
          value={value ?? ''}
          disabled={disabled}
          placeholder={t('adminSettings.voiceMedia.noLimit')}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            const next = event.target.value.trim() === '' ? NaN : Number(event.target.value);
            onChange(Number.isFinite(next) ? Math.min(max, Math.max(1, Math.trunc(next))) : null);
          }}
          className="w-28"
        />
      }
    />
  );
}

function SelectRow({
  label,
  hint,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  options: ReadonlyArray<{ value: number; label: string }>;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <Row
      label={label}
      hint={hint}
      labelFor={id}
      hintId={`${id}-hint`}
      disabled={disabled}
      control={
        <Select
          id={id}
          value={String(value)}
          disabled={disabled}
          aria-describedby={`${id}-hint`}
          onChange={(event) => onChange(Number(event.target.value))}
          className="w-36"
        >
          {options.map((option) => (
            <option key={option.value} value={String(option.value)}>
              {option.label}
            </option>
          ))}
        </Select>
      }
    />
  );
}
