'use client';

import { useCallback, useEffect, useState } from 'react';
import SettingsShell from '@/app/SettingsShell';
import SettingsStickyFooter from '@/app/settings/SettingsStickyFooter';
import { useUserSettings } from '@/app/settings/useUserSettings';
import { Button } from '@/components/ui/Button';
import { Field, RadioList, Select, SliderRow, SwitchRow } from '@/components/ui/Controls';
import { Notice, PageHeader, Row, Rows, Section, type Tone } from '@/components/ui/Page';
import { useT } from '@/lib/i18n/client';
import type { Params, Translator } from '@/lib/i18n/core';
import {
  mergeVoiceVideoPreferences,
  type InputMode,
  type ScreenFps,
  type ScreenQuality,
  type VoiceVideoPreferences,
} from '@/lib/voice-video-preferences';
import { useMediaTests } from './useMediaTests';

type DeviceOption = { deviceId: string; label: string };
type Devices = Record<'audioinput' | 'audiooutput' | 'videoinput', DeviceOption[]>;
type Message = { tone: Tone; key: string; params?: Params };

const NO_DEVICES: Devices = { audioinput: [], audiooutput: [], videoinput: [] };

/**
 * Device names come from the browser and are shown as they are; only the
 * stand-ins for a device the browser has not named yet are ours to word.
 */
function devicesOf(all: MediaDeviceInfo[], kind: keyof Devices, numbered: (n: number) => string): DeviceOption[] {
  const seen = new Set<string>();
  return all
    .filter((device) => device.kind === kind)
    .map((device, index) => ({ deviceId: device.deviceId || 'default', label: device.label || numbered(index + 1) }))
    .filter((device) => !seen.has(device.deviceId) && seen.add(device.deviceId));
}

const SCREEN_QUALITIES: ScreenQuality[] = ['auto', 'low', 'standard', 'high', 'q1440', 'q2160'];

function screenQualityLabel(quality: ScreenQuality, t: Translator): string {
  switch (quality) {
    case 'low':
      return t('settings.voiceVideo.screen.low');
    case 'standard':
      return t('settings.voiceVideo.screen.standard');
    case 'high':
      return t('settings.voiceVideo.screen.high');
    case 'q1440':
      return '1440p';
    case 'q2160':
      return '2160p (4K)';
    default:
      return t('settings.voiceVideo.screen.auto');
  }
}

export default function VoiceVideoSettingsPage() {
  const t = useT();
  const settings = useUserSettings('audio', mergeVoiceVideoPreferences);
  const { value: prefs, ready } = settings;
  const tests = useMediaTests();
  const [devices, setDevices] = useState<Devices>(NO_DEVICES);
  const [micDenied, setMicDenied] = useState(false);
  /** Browsers only name devices once the page may use one. */
  const [unnamed, setUnnamed] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const patch = (part: Partial<VoiceVideoPreferences>) => settings.setValue((current) => ({ ...current, ...part }));

  const listDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setMessage({ tone: 'warning', key: 'settings.voiceVideo.msg.noDevices' });
      return;
    }
    const all = await navigator.mediaDevices.enumerateDevices();
    setUnnamed(all.length === 0 || all.every((device) => !device.label));
    setDevices({
      audioinput: devicesOf(all, 'audioinput', (n) => t('settings.voiceVideo.devices.microphoneN', { n })),
      audiooutput: devicesOf(all, 'audiooutput', (n) => t('settings.voiceVideo.devices.speakersN', { n })),
      videoinput: devicesOf(all, 'videoinput', (n) => t('settings.voiceVideo.devices.cameraN', { n })),
    });
  }, [t]);

  // The list follows what is plugged in while the page is open.
  useEffect(() => {
    void listDevices().catch(() => {});
    const media = navigator.mediaDevices;
    const onChange = () => void listDevices().catch(() => {});
    media?.addEventListener?.('devicechange', onChange);
    return () => media?.removeEventListener?.('devicechange', onChange);
  }, [listDevices]);

  useEffect(() => {
    let cancelled = false;
    let state: PermissionStatus | null = null;
    const read = () => !cancelled && setMicDenied(state?.state === 'denied');
    void navigator.permissions
      ?.query({ name: 'microphone' as PermissionName })
      .then((result) => {
        state = result;
        state.addEventListener('change', read);
        read();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      state?.removeEventListener('change', read);
    };
  }, []);

  async function grantAccess() {
    const refused: string[] = [];
    // Each kind on its own: one combined request fails outright on a
    // computer without a webcam, and microphones then stay unnamed.
    for (const [kindKey, constraints] of [
      ['settings.voiceVideo.msg.kind.microphone', { audio: true }],
      ['settings.voiceVideo.msg.kind.camera', { video: true }],
    ] as const) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        refused.push(t(kindKey));
      }
    }
    await listDevices().catch(() => {});
    setMessage(
      refused.length
        ? { tone: 'warning', key: 'settings.voiceVideo.msg.refreshedPartial', params: { kinds: refused.join(', ') } }
        : null
    );
  }

  async function run(failedKey: string, test: () => Promise<void>) {
    setMessage(null);
    try {
      await test();
      await listDevices();
    } catch (error) {
      setMessage({ tone: 'danger', key: failedKey, params: { error: (error as Error).message } });
    }
  }

  return (
    <SettingsShell scope="user">
      <PageHeader title={t('settings.nav.user.voiceVideo')} description={t('settings.voiceVideo.description')} />
      {micDenied ? (
        <Notice tone="warning" className="mb-6">
          {t('settings.voiceVideo.micBlocked')}
        </Notice>
      ) : null}
      {message ? (
        <Notice tone={message.tone} className="mb-6">
          {t(message.key, message.params)}
        </Notice>
      ) : null}

      <Section
        title={t('settings.voiceVideo.devices.title')}
        description={unnamed ? t('settings.voiceVideo.devices.unnamed') : undefined}
        actions={
          unnamed ? (
            <Button size="sm" variant="primary" onClick={() => void grantAccess()}>
              {t('settings.voiceVideo.devices.grant')}
            </Button>
          ) : null
        }
      >
        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <DeviceField
            label={t('settings.voiceVideo.devices.input')}
            defaultLabel={t('settings.voiceVideo.devices.defaultMicrophone')}
            devices={devices.audioinput}
            value={prefs.inputDeviceId}
            savedLabel={prefs.inputDeviceLabel}
            disabled={!ready}
            onChange={(device) => patch({ inputDeviceId: device.deviceId, inputDeviceLabel: device.label })}
          />
          <DeviceField
            label={t('settings.voiceVideo.devices.output')}
            defaultLabel={t('settings.voiceVideo.devices.defaultSpeakers')}
            devices={devices.audiooutput}
            value={prefs.outputDeviceId}
            savedLabel={prefs.outputDeviceLabel}
            disabled={!ready}
            onChange={(device) => patch({ outputDeviceId: device.deviceId, outputDeviceLabel: device.label })}
          />
        </div>
        <div className="mt-5">
          <SliderRow
            label={t('settings.voiceVideo.audio.outputVolume')}
            value={prefs.outputVolume}
            disabled={!ready}
            onChange={(outputVolume) => patch({ outputVolume })}
          />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            icon={tests.micTesting ? 'stop' : 'mic'}
            onClick={() => void run('settings.voiceVideo.msg.micFailed', () => tests.toggleMic(prefs))}
          >
            {t(tests.micTesting ? 'settings.voiceVideo.audio.stopMicTest' : 'settings.voiceVideo.audio.testMic')}
          </Button>
          <Button
            size="sm"
            icon="volume_up"
            onClick={() => void run('settings.voiceVideo.msg.outputFailed', () => tests.playSpeakers(prefs))}
          >
            {t('settings.voiceVideo.audio.testOutput')}
          </Button>
        </div>
        {tests.micTesting ? (
          <div className="mt-3">
            <div
              role="meter"
              aria-label={t('settings.voiceVideo.audio.level')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={tests.micLevel}
              className="h-2 overflow-hidden rounded-full bg-surface-container"
            >
              <div className="h-full rounded-full bg-success" style={{ width: `${tests.micLevel}%` }} />
            </div>
            <p role="status" className="mt-2 text-[0.8125rem] leading-5 text-text-muted">
              {t('settings.voiceVideo.msg.micRunning')}
            </p>
          </div>
        ) : null}
      </Section>

      <Section title={t('settings.voiceVideo.mode.title')}>
        <RadioList<InputMode>
          label={t('settings.voiceVideo.mode.title')}
          value={prefs.inputMode}
          disabled={!ready}
          onChange={(inputMode) => patch({ inputMode })}
          options={[
            {
              value: 'voice_activity',
              label: t('settings.voiceVideo.mode.voiceActivity'),
              hint: t('settings.voiceVideo.mode.voiceActivityHint'),
            },
            {
              value: 'push_to_talk',
              label: t('settings.voiceVideo.mode.pushToTalk'),
              hint: t('settings.voiceVideo.mode.pushToTalkHint'),
            },
          ]}
        />
      </Section>

      <Section title={t('settings.voiceVideo.processing.title')} description={t('settings.voiceVideo.processing.description')}>
        <Rows>
          <SwitchRow
            label={t('settings.voiceVideo.processing.noise')}
            hint={t('settings.voiceVideo.processing.noiseHint')}
            checked={prefs.noiseSuppression}
            disabled={!ready}
            onChange={(noiseSuppression) => patch({ noiseSuppression })}
          />
          <SwitchRow
            label={t('settings.voiceVideo.processing.echo')}
            hint={t('settings.voiceVideo.processing.echoHint')}
            checked={prefs.echoCancellation}
            disabled={!ready}
            onChange={(echoCancellation) => patch({ echoCancellation })}
          />
          <SwitchRow
            label={t('settings.voiceVideo.processing.gain')}
            hint={t('settings.voiceVideo.processing.gainHint')}
            checked={prefs.automaticGainControl}
            disabled={!ready}
            onChange={(automaticGainControl) => patch({ automaticGainControl })}
          />
          <SwitchRow
            label={t('settings.voiceVideo.processing.isolation')}
            hint={t('settings.voiceVideo.processing.isolationHint')}
            checked={prefs.voiceIsolation}
            disabled={!ready}
            onChange={(voiceIsolation) => patch({ voiceIsolation })}
          />
        </Rows>
      </Section>

      <Section title={t('settings.voiceVideo.camera.title')}>
        <div className="grid items-start gap-5 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <div className="grid aspect-video place-items-center overflow-hidden rounded-xl bg-surface-container text-text-muted">
            <video
              ref={tests.previewRef}
              muted
              playsInline
              autoPlay
              aria-label={t('settings.voiceVideo.camera.preview')}
              className={tests.cameraOn ? 'size-full -scale-x-100 object-cover' : 'hidden'}
            />
            {tests.cameraOn ? null : (
              <span className="flex flex-col items-center gap-1 text-[0.8125rem]">
                <span className="material-symbols-outlined text-[28px]" aria-hidden>
                  videocam_off
                </span>
                {t('settings.voiceVideo.camera.off')}
              </span>
            )}
          </div>
          <div className="space-y-4">
            <DeviceField
              label={t('settings.voiceVideo.devices.camera')}
              defaultLabel={t('settings.voiceVideo.devices.defaultCamera')}
              devices={devices.videoinput}
              value={prefs.cameraDeviceId}
              savedLabel={prefs.cameraLabel}
              disabled={!ready}
              onChange={(device) => {
                const next = { cameraDeviceId: device.deviceId, cameraLabel: device.label };
                patch(next);
                if (tests.cameraOn) {
                  void run('settings.voiceVideo.msg.cameraFailed', () => tests.startCamera({ ...prefs, ...next }));
                }
              }}
            />
            <Button
              size="sm"
              icon={tests.cameraOn ? 'videocam_off' : 'videocam'}
              onClick={() =>
                tests.cameraOn
                  ? tests.stopCamera()
                  : void run('settings.voiceVideo.msg.cameraFailed', () => tests.startCamera(prefs))
              }
            >
              {t(tests.cameraOn ? 'settings.voiceVideo.camera.stop' : 'settings.voiceVideo.camera.start')}
            </Button>
          </div>
        </div>
      </Section>

      <Section title={t('settings.voiceVideo.screen.title')} description={t('settings.voiceVideo.screen.description')}>
        <Rows>
          <Row
            label={t('settings.voiceVideo.screen.quality')}
            labelFor="screen-quality"
            control={
              <Select
                id="screen-quality"
                className="w-44"
                disabled={!ready}
                value={prefs.screenQuality}
                onChange={(event) => patch({ screenQuality: event.target.value as ScreenQuality })}
              >
                {SCREEN_QUALITIES.map((quality) => (
                  <option key={quality} value={quality}>
                    {screenQualityLabel(quality, t)}
                  </option>
                ))}
              </Select>
            }
          />
          <Row
            label={t('settings.voiceVideo.screen.fps')}
            labelFor="screen-fps"
            control={
              <Select
                id="screen-fps"
                className="w-44"
                disabled={!ready}
                value={prefs.screenFps}
                onChange={(event) => patch({ screenFps: event.target.value as ScreenFps })}
              >
                {(['15', '30', '60'] as const).map((fps) => (
                  <option key={fps} value={fps}>{`${fps} FPS`}</option>
                ))}
              </Select>
            }
          />
          <SwitchRow
            label={t('settings.voiceVideo.screen.systemAudio')}
            hint={t('settings.voiceVideo.screen.systemAudioHint')}
            checked={prefs.shareSystemAudio}
            disabled={!ready}
            onChange={(shareSystemAudio) => patch({ shareSystemAudio })}
          />
        </Rows>
      </Section>

      <SettingsStickyFooter
        status={settings.status}
        dirty={settings.dirty}
        busy={settings.busy}
        onSave={() => void settings.save()}
        onDiscard={settings.discard}
      />
    </SettingsShell>
  );
}

/** A device picker that keeps showing the saved device while it is unplugged. */
function DeviceField({
  label,
  defaultLabel,
  devices,
  value,
  savedLabel,
  disabled,
  onChange,
}: {
  label: string;
  defaultLabel: string;
  devices: DeviceOption[];
  value: string;
  savedLabel: string;
  disabled: boolean;
  onChange: (device: DeviceOption) => void;
}) {
  const options = devices.some((device) => device.deviceId === 'default')
    ? devices
    : [{ deviceId: 'default', label: defaultLabel }, ...devices];
  const shown = options.some((device) => device.deviceId === value)
    ? options
    : [...options, { deviceId: value, label: savedLabel }];
  return (
    <Field label={label}>
      {(ids) => (
        <Select
          {...ids}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            const device = shown.find((option) => option.deviceId === event.target.value);
            if (device) onChange(device);
          }}
        >
          {shown.map((device) => (
            <option key={device.deviceId} value={device.deviceId}>
              {device.label}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}
