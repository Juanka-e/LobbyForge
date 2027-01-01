'use client';

import { useLobbyVoice, ConnectionState } from './LobbyVoiceProvider';
import { LobbyPresenceMenu } from './LobbyPresenceMenu';
import { useT } from '@/lib/i18n/client';
import { isVoiceReconnecting } from '@/lib/voice-connection';
import Link from 'next/link';

/**
 * The bottom of the sidebar: the call you are in, and you.
 *
 * The call panel exists only while there is a call (or one is starting,
 * or LiveKit is reconnecting) — it used to sit there saying "Voice Ready"
 * over three disabled buttons. Mic and deafen follow the same rule. A
 * voice error shows with or without a call: it is usually why there is none.
 */

export interface LobbyVoiceFooterProps {
  /** The voice channel's name while in one; the community's otherwise. */
  serverName: string;
  channelNames?: Readonly<Record<string, string>>;
  hasUser: boolean;
  /** The local user's display name (avatar initial). */
  displayName?: string;
}

export function LobbyVoiceFooter({ serverName, channelNames, hasUser, displayName }: LobbyVoiceFooterProps) {
  const t = useT();
  const voice = useLobbyVoice();
  const connected = voice.connectionState === ConnectionState.Connected && !!voice.activeChannelId;
  // LiveKit resumes a dropped signal connection as SignalReconnecting (the
  // common case: the media path may still be up) and only falls back to a
  // full Reconnecting when that fails. Either way the person is still in
  // the room — for up to two minutes (lib/voice-resume.ts) — so say so,
  // and keep Disconnect usable to stop waiting.
  const reconnecting = !!voice.activeChannelId && isVoiceReconnecting(voice.connectionState);
  const connecting = voice.connecting || voice.connectionState === ConnectionState.Connecting || reconnecting;
  const stateLabel = connecting
    ? reconnecting
      ? t('lobby.voice.reconnecting')
      : t('lobby.voice.connecting')
    : t('lobby.voice.connected');
  const inCall = connected || connecting;
  const roomName = (voice.activeChannelId && channelNames?.[voice.activeChannelId]) || serverName;
  // security-review AUTHZ-006 follow-up: a timeout (canPublish:false)
  // withholds the mic, camera and screen share. Turning one ON is
  // disabled with the reason as its label; switching a still-live one OFF
  // stays possible.
  const timedOut = voice.publishBlockedReason === 'timeout';
  const publishBlocked = connected && voice.publishBlocked === true;
  const blockedTitle = timedOut ? t('lobby.voice.blockedTimedOut') : t('lobby.voice.publishUnavailable');
  const screenShareBlocked = publishBlocked && !voice.screenShareEnabled;
  const cameraBlocked = publishBlocked && !voice.cameraEnabled;
  const micBlocked = publishBlocked && !voice.micEnabled;
  const micModeratedTitle = timedOut ? t('lobby.voice.blockedTimedOut') : t('lobby.voice.micMutedByMod');

  return (
    <div className="mt-auto flex-none border-t border-border-subtle bg-surface-dim">
      {inCall || voice.error ? (
        <div className="border-b border-border-subtle px-2 py-2" data-testid="voice-panel">
          {inCall ? (
            <div className="flex items-center">
              <div className="min-w-0 flex-1 pl-1">
                <p className={`flex items-center gap-1 text-[13px] font-semibold leading-5 ${connecting ? 'text-ember' : 'text-success'}`}>
                  <span
                    className={`material-symbols-outlined text-[16px] ${connecting ? 'motion-safe:animate-spin' : ''}`}
                    aria-hidden
                  >
                    {connecting ? 'progress_activity' : 'graphic_eq'}
                  </span>
                  <span className="truncate" title={stateLabel}>{stateLabel}</span>
                </p>
                <p className="truncate text-[12px] leading-4 text-text-secondary">{roomName}</p>
              </div>
              <FooterButton
                icon={voice.screenShareEnabled ? 'stop_screen_share' : 'screen_share'}
                label={screenShareBlocked ? blockedTitle : voice.screenShareEnabled ? t('lobby.voice.screenShareStop') : t('lobby.voice.screenShareStart')}
                disabled={!connected || screenShareBlocked}
                tone={voice.screenShareEnabled ? 'on' : 'plain'}
                onClick={() => void voice.toggleScreenShare()}
              />
              <FooterButton
                icon={voice.cameraEnabled ? 'videocam' : 'videocam_off'}
                label={cameraBlocked ? blockedTitle : voice.cameraEnabled ? t('lobby.voice.cameraOff') : t('lobby.voice.cameraOn')}
                disabled={!connected || cameraBlocked}
                tone={voice.cameraEnabled ? 'on' : 'plain'}
                onClick={() => void voice.toggleCamera()}
              />
              <FooterButton
                icon="call_end"
                title={t('lobby.voice.disconnect')}
                label={t('lobby.voice.disconnectAria')}
                // Usable while connecting too: a join that hangs must be cancellable.
                tone="leave"
                onClick={() => void voice.disconnect()}
              />
            </div>
          ) : null}
          {voice.error ? (
            <p className="mt-1 line-clamp-3 px-1 text-[12px] leading-4 text-danger" role="alert" title={voice.error}>
              {voice.error}
            </p>
          ) : null}
          {connected && voice.audioBlocked && voice.startAudio ? (
            <button
              type="button"
              onClick={() => void voice.startAudio?.()}
              className="mt-2 w-full rounded-md bg-primary-container px-2 py-1.5 text-[13px] font-semibold text-on-primary-container transition-[filter] hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {t('lobby.voice.audioBlocked')}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="flex h-14 items-center justify-between gap-1 px-2">
        <LobbyPresenceMenu
          displayName={displayName ?? ''}
          hasUser={hasUser}
          status={voice.presenceStatus}
          onChange={voice.setPresenceStatus}
          voiceLabel={
            connected
              ? voice.serverMuted
                ? timedOut
                  ? t('lobby.voice.timedOut')
                  : t('lobby.voice.serverMuted')
                : voice.micEnabled
                  ? t('lobby.voice.unmuted')
                  : t('lobby.voice.muted')
              : null
          }
        />
        <div className="flex flex-none items-center">
          {connected ? (
            <>
              <FooterButton
                icon={voice.micEnabled ? 'mic' : 'mic_off'}
                title={voice.serverMuted ? micModeratedTitle : voice.micEnabled ? t('lobby.voice.micMute') : t('lobby.voice.micUnmute')}
                label={voice.serverMuted ? micModeratedTitle : voice.micEnabled ? t('lobby.voice.micMuteAria') : t('lobby.voice.micUnmuteAria')}
                disabled={micBlocked}
                tone={voice.micEnabled ? 'plain' : 'off'}
                onClick={() => void voice.toggleMic()}
              />
              <FooterButton
                icon={voice.deafenEnabled ? 'headset_off' : 'headphones'}
                title={voice.deafenEnabled ? t('lobby.voice.undeafen') : t('lobby.voice.deafen')}
                label={voice.deafenEnabled ? t('lobby.voice.undeafen') : t('lobby.voice.deafenAria')}
                tone={voice.deafenEnabled ? 'off' : 'plain'}
                onClick={() => voice.toggleDeafen()}
              />
            </>
          ) : null}
          <Link
            href="/settings/voice-video"
            title={t('lobby.voice.settings')}
            aria-label={t('lobby.voice.settingsAria')}
            className="grid size-8 place-items-center rounded-md text-text-secondary transition-colors hover:bg-surface-container hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden>settings</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

const FOOTER_TONES = {
  plain: 'text-text-secondary hover:bg-surface-container hover:text-text-primary',
  /** Something of yours is being sent. */
  on: 'bg-primary/15 text-primary hover:bg-primary/25',
  /** You are muted or deafened. */
  off: 'bg-danger/15 text-danger hover:bg-danger/25',
  leave: 'text-danger hover:bg-danger/15',
} as const;

function FooterButton({
  icon,
  label,
  title = label,
  tone,
  disabled = false,
  onClick,
}: {
  icon: string;
  label: string;
  title?: string;
  tone: keyof typeof FOOTER_TONES;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={label}
      className={`grid size-8 flex-none place-items-center rounded-md transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 ${FOOTER_TONES[tone]}`}
    >
      <span className="material-symbols-outlined text-[20px]" aria-hidden>{icon}</span>
    </button>
  );
}
