'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  Room,
  RoomEvent,
  ConnectionState,
  DisconnectReason,
  Track,
  supportsAudioOutputSelection,
  type LocalTrack,
  type Participant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type AudioCaptureOptions,
  type VideoCaptureOptions,
  type ScreenShareCaptureOptions,
} from 'livekit-client';
import { resolveBrowserLiveKitUrl } from '@/lib/public-endpoints';
import { GuestVerificationDialog } from '@/components/captcha/GuestVerificationDialog';
import { readCaptchaRefusal } from '@/components/captcha/types';
import { useT } from '@/lib/i18n/client';
import type { Params } from '@/lib/i18n/core';
import { resolveParticipantName } from './participant-name';
import {
  mergeVoiceVideoPreferences,
  type ScreenFps,
  type ScreenQuality,
  type VoiceVideoPreferences,
} from '@/lib/voice-video-preferences';
import {
  mergeKeybindPreferences,
  type KeybindPreferences,
} from '@/lib/keybind-preferences';
import { VOICE_TEST_STATE_EVENT, type VoiceTestKind } from '@/lib/voice-test-events';
import { voiceBlockedNotice } from '@/lib/voice-block-notice';
import { disconnectReasonNotice } from '@/lib/voice-disconnect-notice';
import { isInVoiceRoom } from '@/lib/voice-connection';
import { onUserSettingsChanged } from '@/lib/user-settings-event';
import { handleEmailUnverified } from '@/components/email-verification/email-status-store';
import {
  isMicrophoneBlocked,
  publishBlockAtJoin,
  publishBlockFromPermissions,
  resolvePublishBlockReason,
  type PublishBlock,
  type PublishBlockedReason,
} from '@/lib/voice-publish-state';
import {
  readStoredPresenceStatus,
  storePresenceStatus,
  type PresenceStatus,
} from '@/lib/presence-status';
import {
  hasAllowedAudioPublication,
  isRemotePublicationAllowed,
  isTrackKindAllowedForSource,
} from '@/lib/voice-track-policy';
import {
  VOICE_RESUME_HEARTBEAT_MS,
  VoiceReconnectPolicy,
  clearLobbyView,
  clearVoiceResume,
  holdVoiceLock,
  isVoiceLockHeldElsewhere,
  planVoiceResume,
  readLobbyView,
  readMicrophonePermission,
  readNavigationType,
  readVoiceResume,
  touchVoiceResume,
  tryAcquireVoiceLock,
  voiceAutoRetryAllowed,
  voiceResumeClearsOnDisconnect,
  voiceResumeClearsOnRefusal,
  writeLobbyView,
  writeVoiceResume,
  type VoiceLock,
  type VoiceResumeOffer,
} from '@/lib/voice-resume';

/**
 * M21.4a - LiveKit voice connection scoped to the standalone lobby.
 *
 * The provider owns a single `livekit-client` `Room` and exposes the
 * minimal surface the sidebar voice channels + the voice footer need:
 *
 *   - `connectToChannel(channelId)` - disconnects any current room,
 *     mints a LiveKit JWT scoped to `(serverId, channelId)` through
 *     `/api/livekit/token`, connects, publishes the local mic (muted
 *     by default), and starts the 5s presence heartbeat.
 *   - `disconnect()` - tears down the room + heartbeat.
 *   - `toggleMic()` - flips `localParticipant.setMicrophoneEnabled`.
 *   - `connectionState`, `participants`, `micEnabled`, `activeChannelId`,
 *     `connecting`, `error` - render state.
 *
 * The provider is intentionally narrow: video tile grid + screen share
 * are M21.4b/c. This slice ships the "click a voice channel in the
 * lobby -> audio connects inline, no page navigation" loop.
 */

export interface LobbyVoiceParticipant {
  id: string;
  identity: string;
  /** What to show: the member's name, or a translated "Unknown member" — never the identity. */
  name: string;
  /**
   * False while `name` is only that placeholder. Surfaces that keep names
   * of their own (a game's bench) pass `null` instead of the placeholder.
   * Absent means known.
   */
  nameKnown?: boolean;
  isLocal: boolean;
  isSpeaking: boolean;
  micEnabled: boolean;
  /** True when this participant is publishing a camera track. */
  cameraEnabled: boolean;
  /** True when this participant is publishing a screen-share track. */
  hasScreenShare: boolean;
  /**
   * The participant may not publish a microphone: a moderator server mute,
   * a timeout (canPublish:false — security-review AUTHZ-006), or a role
   * without SPEAK.
   */
  serverMuted?: boolean;
}

/**
 * The centre column is the app's single work surface: chat, the video
 * grid, a direct message and the activities hub all render there. They
 * used to be separate full-page routes, which threw away the channel
 * list, the member roster and the voice controls on every hop.
 */
export type MainViewMode = 'chat' | 'voice' | 'dm' | 'activity';

export interface ActiveDm {
  channelId: string;
  name: string;
  avatarUrl: string | null;
  /** The other person — the header and their messages open their profile card. */
  otherUserId?: string | null;
}

export interface ActiveActivityChannel {
  channelId: string;
  channelName: string;
}

export interface LobbyVoiceContextValue {
  serverId: string;
  livekitUrl: string;
  activeChannelId: string | null;
  connectionState: ConnectionState;
  connecting: boolean;
  error: string | null;
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenShareEnabled: boolean;
  screenSharePolicy: { maxHeight: number; maxFps: number };
  screenSharePreference: { quality: ScreenQuality; fps: ScreenFps };
  deafenEnabled: boolean;
  participants: LobbyVoiceParticipant[];
  /**
   * What the centre column shows. Everything the user opens from the
   * sidebar lands HERE rather than on its own page, so the channel
   * list, the roster and the voice controls stay put.
   */
  mainViewMode: MainViewMode;
  /** The conversation shown in 'dm' mode. */
  activeDm: ActiveDm | null;
  /** The voice channel whose activities are shown in 'activity' mode. */
  activeActivityChannel: ActiveActivityChannel | null;
  /** Active text channel id — switchable from sidebar. */
  activeTextChannelId: string | null;
  /** Active text channel name for display. */
  activeTextChannelName: string;
  connectToChannel: (channelId: string) => Promise<void>;
  disconnect: () => Promise<void>;
  toggleMic: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  /** Applies at once; resolves whether it was also saved for next time. */
  setScreenSharePreference: (quality: ScreenQuality, fps: ScreenFps) => Promise<boolean>;
  toggleDeafen: () => void;
  setMainViewMode: (mode: MainViewMode) => void;
  setActiveTextChannel: (channelId: string, channelName: string) => void;
  /** Open a direct message in the centre column. */
  openDm: (dm: ActiveDm) => void;
  /** Open the activities surface for a voice channel in the centre column. */
  openActivities: (channel: ActiveActivityChannel) => void;
  getParticipantCameraTrack: (identity: string) => MediaStreamTrack | null;
  getParticipantScreenShareTrack: (identity: string) => MediaStreamTrack | null;
  isScreenShareJoined: (identity: string) => boolean;
  joinScreenShare: (identity: string) => Promise<void>;
  leaveScreenShare: (identity: string) => Promise<void>;
  /** Set the local playback volume (0..1) for a remote participant's audio. */
  setRemoteVolume: (identity: string, volume: number) => void;
  /** Get the current local playback volume for a remote participant. */
  getRemoteVolume: (identity: string) => number;
  /** The status the local user picked (Online / Idle / DND / Invisible). */
  presenceStatus: PresenceStatus;
  /** Change it: persisted locally and sent with every presence heartbeat. */
  setPresenceStatus: (status: PresenceStatus) => void;
  /** A moderator server-muted this user (the mic cannot be turned on). */
  serverMuted?: boolean;
  /**
   * Nothing may be published — no mic, camera or screen share
   * (canPublish:false: a timeout, security-review AUTHZ-006). The
   * controls disable turning anything on.
   */
  publishBlocked?: boolean;
  /** Why publishing is restricted, for the copy; null when it is not. */
  publishBlockedReason?: PublishBlockedReason | null;
  /** The browser blocked audio playback; `startAudio` must run from a click. */
  audioBlocked?: boolean;
  startAudio?: () => Promise<void>;
  /**
   * The voice channel this tab dropped out of (a reload, or LiveKit gave
   * up reconnecting) and can go back to; null while in voice or joining.
   * docs/ACTIVITY_INTEGRITY_AND_RESILIENCE.md §3.2.
   */
  voiceResume?: VoiceResumeOffer | null;
  /** Go back to `voiceResume`'s channel. Run it from a click. */
  resumeVoice?: () => Promise<void>;
  /** Not going back: forget the offer. */
  dismissVoiceResume?: () => void;
}

// Exported so component tests can wrap consumers (e.g. LobbyVoiceFooter) in
// a mocked context provider without mounting the full LiveKit provider.
export const LobbyVoiceContext = createContext<LobbyVoiceContextValue | null>(null);

const HEARTBEAT_INTERVAL_MS = 5_000;
const ONLINE_HEARTBEAT_INTERVAL_MS = 30_000;

interface Guest {
  gid: string;
  uid: string | null;
  name: string;
}

interface TokenResponse {
  token: string;
  identity: string;
  room: string;
  expiresAt: number;
  /** Runtime LiveKit URL (null → same-origin /livekit). */
  livekitUrl?: string | null;
  // VOICE-001: per-user ephemeral TURN credentials (coturn REST auth).
  iceServers?: RTCIceServer[];
  serverVoiceSettings?: {
    /** Server mute OR timeout: the microphone is withheld either way. */
    serverMuted?: boolean;
    publishBlockedReason?: PublishBlockedReason | null;
    requirePushToTalk: boolean;
    startMuted: boolean;
    maxScreenShareHeight: number;
    maxScreenShareFps: number;
  };
}

type SettingsResponse = {
  settings: {
    audio: Record<string, unknown>;
    keybinds: Record<string, unknown>;
  };
};

function audioCaptureOptions(prefs: VoiceVideoPreferences): AudioCaptureOptions {
  return {
    deviceId: prefs.inputDeviceId && prefs.inputDeviceId !== 'default'
      ? { exact: prefs.inputDeviceId }
      : undefined,
    echoCancellation: prefs.echoCancellation,
    noiseSuppression: prefs.noiseSuppression,
    // Where the browser has it; it takes the place of noise suppression there.
    voiceIsolation: prefs.voiceIsolation,
    autoGainControl: prefs.automaticGainControl,
  };
}

// security-review AUTHZ-006 follow-up: a timed-out member is granted
// canPublish:false with an EMPTY source list, which the old
// "non-empty list without the mic" check read as a normal speaker. The
// helpers in lib/voice-publish-state start from canPublish.
function isMicrophoneRevoked(room: Room): boolean {
  return isMicrophoneBlocked(room.localParticipant.permissions);
}

interface PublishState {
  block: PublishBlock;
  reason: PublishBlockedReason | null;
}

const NO_PUBLISH_BLOCK: PublishState = { block: 'none', reason: null };

/** The local grant as it stands now; `previous` until LiveKit reports one. */
function livePublishState(
  room: Room,
  previous: PublishState,
  joinReason: PublishBlockedReason | null
): PublishState {
  const permissions = room.localParticipant.permissions;
  if (!permissions) return previous;
  const block = publishBlockFromPermissions(permissions);
  return { block, reason: resolvePublishBlockReason(block, joinReason) };
}

function localMicOn(room: Room): boolean {
  const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
  return !!pub?.track && !pub.isMuted;
}

/**
 * What the voice error line shows. The provider's helpers run outside
 * React (event handlers, LiveKit callbacks) and cannot call `useT`, so
 * they hand back a catalogue KEY; the provider resolves it with the
 * viewer's translator when it renders. An exception of the browser's or
 * LiveKit's ("could not establish pc connection") goes to the console; the
 * person gets a sentence they can act on.
 */
type VoiceNotice = { key: string; params?: Params };

/** Thrown for failures whose message is ours, so the catch keeps the key. */
class VoiceNoticeError extends Error {
  readonly notice: { key: string; params?: Params };
  constructor(notice: { key: string; params?: Params }) {
    super(notice.key);
    this.notice = notice;
  }
}

function noticeFromError(error: unknown): VoiceNotice {
  if (error instanceof VoiceNoticeError) return error.notice;
  console.warn('[voice] could not connect:', error);
  return { key: 'lobby.voice.error.connectFailed' };
}

function microphoneErrorNotice(error: unknown, joinedListenOnly: boolean): VoiceNotice {
  const name = error instanceof DOMException ? error.name : (error as { name?: string } | null)?.name ?? '';
  // Whole sentences, not a translated suffix glued on: "You joined
  // listen-only" does not attach the same way in every language.
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return { key: joinedListenOnly ? 'lobby.voice.error.micDeniedListenOnly' : 'lobby.voice.error.micDenied' };
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return { key: joinedListenOnly ? 'lobby.voice.error.micNotFoundListenOnly' : 'lobby.voice.error.micNotFound' };
  }
  if (name === 'NotReadableError') {
    return { key: joinedListenOnly ? 'lobby.voice.error.micBusyListenOnly' : 'lobby.voice.error.micBusy' };
  }
  return { key: joinedListenOnly ? 'lobby.voice.error.micFailedListenOnly' : 'lobby.voice.error.micFailed' };
}

const SERVER_MUTED_NOTICE: VoiceNotice = { key: 'lobby.voice.error.serverMuted' };
const TIMED_OUT_NOTICE: VoiceNotice = { key: 'lobby.voice.error.timedOut' };

function publishBlockedNotice(reason: PublishBlockedReason | null): VoiceNotice {
  return reason === 'timeout' ? TIMED_OUT_NOTICE : SERVER_MUTED_NOTICE;
}

function storedRemoteVolume(identity: string): number {
  try {
    const stored = window.localStorage.getItem(`lf-vol-${identity}`);
    const value = stored !== null ? Number(stored) : 1;
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
  } catch {
    return 1;
  }
}

function cameraCaptureOptions(prefs: VoiceVideoPreferences): VideoCaptureOptions {
  return {
    deviceId: prefs.cameraDeviceId && prefs.cameraDeviceId !== 'default'
      ? { exact: prefs.cameraDeviceId }
      : undefined,
  };
}

function mediaErrorNotice(error: unknown, kind: 'camera' | 'screen'): VoiceNotice {
  const name = error instanceof DOMException ? error.name : '';
  const camera = kind === 'camera';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return { key: camera ? 'lobby.voice.error.cameraDenied' : 'lobby.voice.error.screenDenied' };
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return { key: camera ? 'lobby.voice.error.cameraNotFound' : 'lobby.voice.error.screenNotFound' };
  }
  if (name === 'NotReadableError') {
    return { key: camera ? 'lobby.voice.error.cameraBusy' : 'lobby.voice.error.screenBusy' };
  }
  return { key: camera ? 'lobby.voice.error.cameraFailed' : 'lobby.voice.error.screenFailed' };
}

function screenShareOptions(
  prefs: VoiceVideoPreferences,
  policy: { maxHeight: number; maxFps: number }
): ScreenShareCaptureOptions {
  const requestedHeight = prefs.screenQuality === 'low'
    ? 480
    : prefs.screenQuality === 'standard'
      ? 720
      : prefs.screenQuality === 'high'
        ? 1080
        : prefs.screenQuality === 'q1440'
          ? 1440
          : prefs.screenQuality === 'q2160'
            ? 2160
        : policy.maxHeight;
  const height = Math.min(requestedHeight, policy.maxHeight);
  const width = Math.round((height * 16) / 9);
  const frameRate = Math.min(Number(prefs.screenFps), policy.maxFps);
  return {
    audio: prefs.shareSystemAudio,
    systemAudio: prefs.shareSystemAudio ? 'include' : 'exclude',
    resolution: { width, height, frameRate },
  };
}

function participantToView(
  p: Participant,
  knownNames: Record<string, string>,
  unknownName: string
): LobbyVoiceParticipant {
  const identity = p.identity;
  const resolvedName = resolveParticipantName(identity, p.name, knownNames);
  const isLocal = p.isLocal;
  const pubs = Array.from(p.videoTrackPublications.values());
  // beta-review: the MICROPHONE publication (not screen-share audio), and a
  // muted local track counts as off — it stays published while muted.
  // security-review AUTHZ-006 follow-up: only real AUDIO counts as the
  // microphone (a video track labelled Microphone is never subscribed).
  const sourceMicPub = p.getTrackPublication(Track.Source.Microphone);
  const audioPub = sourceMicPub?.kind === Track.Kind.Audio ? sourceMicPub : undefined;
  const micEnabled = isLocal
    ? !!audioPub?.track && !audioPub.isMuted
    : !!audioPub?.track && !audioPub.track.isMuted;
  const cameraEnabled = pubs.some((pub) =>
    pub.source === Track.Source.Camera
    && !pub.isMuted
    && pub.track?.mediaStreamTrack.readyState === 'live'
  );
  const hasScreenShare = pubs.some((pub) =>
    pub.source === Track.Source.ScreenShare
    && !pub.isMuted
    && (!isLocal || pub.track?.mediaStreamTrack.readyState === 'live')
  );
  return {
    id: identity,
    identity,
    name: resolvedName ?? unknownName,
    nameKnown: resolvedName !== null,
    isLocal,
    // LiveKit derives "speaking" from every AUDIO track, mislabelled ones
    // included — a remote participant must publish audio under an audio
    // source (microphone / screen-share audio) to light up.
    isSpeaking: p.isSpeaking && (isLocal || hasAllowedAudioPublication(p.audioTrackPublications.values())),
    micEnabled,
    cameraEnabled,
    hasScreenShare,
    // A timed-out member (canPublish:false) shows as muted in every roster.
    serverMuted: isMicrophoneBlocked(p.permissions),
  };
}

export interface LobbyVoiceProviderProps {
  serverId: string;
  livekitUrl: string;
  /** Initial name lookup for participant identity -> display name. */
  knownNames: Record<string, string>;
  /** Display name for the local participant (sent on mic publish). */
  localDisplayName: string;
  /** Initial active text channel (from SSR). */
  initialTextChannelId?: string | null;
  initialTextChannelName?: string;
  /** Conversation to open on first paint (a /dm/<id> deep link). */
  initialDm?: ActiveDm | null;
  /**
   * The voice channels this viewer can see. Names the channel to go back
   * to after a reload, and a channel that is no longer here is not offered.
   */
  voiceChannels?: ReadonlyArray<{ id: string; name: string }>;
  children: ReactNode;
}

export function LobbyVoiceProvider({
  serverId,
  livekitUrl,
  knownNames,
  localDisplayName,
  initialTextChannelId,
  initialTextChannelName,
  initialDm,
  voiceChannels,
  children,
}: LobbyVoiceProviderProps) {
  const t = useT();
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    ConnectionState.Disconnected
  );
  const [connecting, setConnecting] = useState(false);
  const [errorNotice, setError] = useState<VoiceNotice | null>(null);
  // Resolved on every render, so the message follows the viewer's language.
  const error = errorNotice ? t(errorNotice.key, errorNotice.params) : null;
  const [micEnabled, setMicEnabled] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [screenShareEnabled, setScreenShareEnabled] = useState(false);
  const [screenSharePolicy, setScreenSharePolicy] = useState({ maxHeight: 1080, maxFps: 30 });
  const [screenSharePreference, setScreenSharePreferenceState] = useState<{ quality: ScreenQuality; fps: ScreenFps }>({ quality: 'auto', fps: '30' });
  const [joinedScreenShares, setJoinedScreenShares] = useState<Set<string>>(() => new Set());
  const [deafenEnabled, setDeafenEnabled] = useState(false);
  // beta-review: both heartbeats used to hard-code `status: 'online'`, so
  // the presence status the API has always accepted could never be set.
  // The choice is restored from localStorage on mount (see the effect
  // below) so a reload doesn't silently flip the user back to Online.
  const [presenceStatus, setPresenceStatusState] = useState<PresenceStatus>('online');
  const presenceStatusRef = useRef<PresenceStatus>('online');
  // What the local grant blocks, and why. The ref mirrors it for event
  // handlers and callbacks; `joinBlockReasonRef` keeps the reason the token
  // reported, the only source that can say "timeout" for sure.
  const [publishState, setPublishStateValue] = useState<PublishState>(NO_PUBLISH_BLOCK);
  const publishStateRef = useRef<PublishState>(NO_PUBLISH_BLOCK);
  const joinBlockReasonRef = useRef<PublishBlockedReason | null>(null);
  const setPublishState = useCallback((next: PublishState) => {
    publishStateRef.current = next;
    setPublishStateValue((current) =>
      current.block === next.block && current.reason === next.reason ? current : next
    );
  }, []);
  const resetPublishState = useCallback(() => {
    joinBlockReasonRef.current = null;
    setPublishState(NO_PUBLISH_BLOCK);
  }, [setPublishState]);
  const serverMuted = publishState.block !== 'none';
  const publishBlocked = publishState.block === 'all';
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [participants, setParticipants] = useState<LobbyVoiceParticipant[]>([]);
  const [mainViewMode, setMainViewMode] = useState<MainViewMode>(initialDm ? 'dm' : 'chat');
  const [activeDm, setActiveDm] = useState<ActiveDm | null>(initialDm ?? null);
  const [activeActivityChannel, setActiveActivityChannel] = useState<ActiveActivityChannel | null>(null);
  const [activeTextChannelId, setActiveTextChannelId] = useState<string | null>(initialTextChannelId ?? null);
  const [activeTextChannelName, setActiveTextChannelName] = useState<string>(initialTextChannelName ?? 'general');

  const setActiveTextChannel = useCallback((channelId: string, channelName: string) => {
    setActiveTextChannelId(channelId);
    setActiveTextChannelName(channelName);
    setMainViewMode('chat');
  }, []);

  const openDm = useCallback((dm: ActiveDm) => {
    setActiveDm(dm);
    setMainViewMode('dm');
  }, []);

  const openActivities = useCallback((channel: ActiveActivityChannel) => {
    setActiveActivityChannel(channel);
    setMainViewMode('activity');
  }, []);

  // Coming back to voice (docs/ACTIVITY_INTEGRITY_AND_RESILIENCE.md §3.2;
  // the rules are in lib/voice-resume.ts): the channel this tab dropped out
  // of and may go back to, the voice lock it holds while in voice, and the
  // single retry a returning network and a returning tab each get.
  const [resumeOffer, setResumeOffer] = useState<VoiceResumeOffer | null>(null);
  const voiceLockRef = useRef<VoiceLock | null>(null);
  const retryArmedRef = useRef({ online: false, visible: false });
  const voiceChannelsRef = useRef(voiceChannels);
  voiceChannelsRef.current = voiceChannels;
  const activeChannelIdRef = useRef(activeChannelId);
  activeChannelIdRef.current = activeChannelId;
  const channelNameFor = useCallback(
    (channelId: string): string | null => voiceChannelsRef.current?.find((c) => c.id === channelId)?.name ?? null,
    []
  );
  /** Nothing to go back to: forget the record, the offer and the retries. */
  const dropVoiceResume = useCallback(() => {
    clearVoiceResume();
    setResumeOffer(null);
    retryArmedRef.current = { online: false, visible: false };
  }, []);
  /**
   * Out of voice without leaving (LiveKit gave up, the server restarted,
   * the page was frozen): offer the way back while the record stands, and
   * try once more when the network or the tab comes back.
   */
  const offerVoiceResume = useCallback(() => {
    const saved = readVoiceResume();
    if (!saved || saved.serverId !== serverId) return;
    setResumeOffer({
      channelId: saved.channelId,
      channelName: channelNameFor(saved.channelId) ?? saved.channelName,
    });
    retryArmedRef.current = { online: true, visible: true };
  }, [serverId, channelNameFor]);
  const [guest, setGuest] = useState<Guest | null>(null);
  // The latest guest known to this provider, written as soon as a lookup or
  // the bot check settles — before React re-renders with `guest`.
  const guestRef = useRef<Guest | null>(null);
  // Bot protection: a NEW guest may have to pass a challenge first
  // (docs/CAPTCHA.md §6). 'open' shows the dialog; 'dismissed' means the
  // person closed it, and joining a voice channel opens it again.
  const [guestCheck, setGuestCheck] = useState<'closed' | 'open' | 'dismissed'>('closed');
  // Live copy for connectToChannel, which may read it after awaiting.
  const guestCheckRef = useRef(guestCheck);
  guestCheckRef.current = guestCheck;
  // The mount-time session lookup while it is in flight (null once it has
  // settled). It resolves to the guest, or to null when there is none: a
  // challenge to pass, or a failure the lookup has already reported. A
  // voice channel clicked right after the lobby loads waits on it.
  const sessionLookupRef = useRef<Promise<Guest | null> | null>(null);

  const roomRef = useRef<Room | null>(null);
  const remoteAudioContainerRef = useRef<HTMLDivElement | null>(null);
  const remoteAudioElementsRef = useRef<Map<string, HTMLMediaElement>>(new Map());
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Cumulative bytes observed at the previous bandwidth sample. 0 means
  // "no baseline yet" — the first sample establishes the baseline and
  // reports no delta.
  const lastBandwidthBytesRef = useRef(0);
  const voicePrefsRef = useRef<VoiceVideoPreferences>(mergeVoiceVideoPreferences({}));
  const screenSharePolicyRef = useRef({ maxHeight: 1080, maxFps: 30 });
  const keybindPrefsRef = useRef<KeybindPreferences>(mergeKeybindPreferences({}));
  const voiceTestRestoreRef = useRef<{ kind: VoiceTestKind; micEnabled: boolean; deafenEnabled: boolean } | null>(null);
  // Effective input mode after applying the server's requirePushToTalk
  // policy. Read by the push-to-talk keybind effect so the handler stays
  // active even when the server forces PTT over the user's preference.
  const effectiveInputModeRef = useRef<'voice_activity' | 'push_to_talk'>('voice_activity');
  // Live copy for event handlers (avoid re-subscribing on every render).
  const knownNamesRef = useRef<Record<string, string>>(knownNames);
  knownNamesRef.current = knownNames;
  // Shown for a participant whose name is not known yet (never their id).
  const unknownNameRef = useRef(t('lobby.voice.unknownMember'));
  unknownNameRef.current = t('lobby.voice.unknownMember');
  // beta-review: deafen must also cover publications that appear LATER
  // (new joiners, first unmute, reconnect) — handlers read this ref.
  const deafenRef = useRef(false);
  deafenRef.current = deafenEnabled;
  // Mic state the user asked for before deafening (restored on undeafen).
  const micBeforeDeafenRef = useRef<boolean | null>(null);

  const loadVoicePreferences = useCallback(async (): Promise<VoiceVideoPreferences> => {
    try {
      const res = await fetch('/api/settings/me', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`settings ${res.status}`);
      const data = (await res.json()) as SettingsResponse;
      const prefs = mergeVoiceVideoPreferences(data.settings.audio);
      keybindPrefsRef.current = mergeKeybindPreferences(data.settings.keybinds);
      voicePrefsRef.current = prefs;
      setScreenSharePreferenceState({ quality: prefs.screenQuality, fps: prefs.screenFps });
      return prefs;
    } catch {
      const prefs = mergeVoiceVideoPreferences({});
      voicePrefsRef.current = prefs;
      setScreenSharePreferenceState({ quality: prefs.screenQuality, fps: prefs.screenFps });
      return prefs;
    }
  }, []);

  // Settings open over the lobby: what was just saved there counts from now
  // on (keybinds, push to talk, the next time a device is opened).
  useEffect(
    () =>
      onUserSettingsChanged((settings) => {
        if (settings.keybinds !== undefined) keybindPrefsRef.current = mergeKeybindPreferences(settings.keybinds);
        if (settings.audio !== undefined) {
          const prefs = mergeVoiceVideoPreferences(settings.audio);
          voicePrefsRef.current = prefs;
          setScreenSharePreferenceState({ quality: prefs.screenQuality, fps: prefs.screenFps });
        }
      }),
    []
  );

  const applyRemoteAudio = useCallback((room: Room, enabled: boolean) => {
    for (const participant of room.remoteParticipants.values()) {
      for (const publication of participant.audioTrackPublications.values()) {
        publication.setEnabled(enabled);
      }
    }
  }, []);

  const detachRemoteAudio = useCallback((track?: RemoteTrack) => {
    if (track) {
      for (const element of track.detach()) {
        element.remove();
      }
      // beta-review: livekit-client may already have detached the track
      // internally (unsubscribe on participant leave), in which case
      // `track.detach()` returns [] and our element lingered in the DOM —
      // one stale <audio> per rejoin. Remove by our own key as well.
      for (const [key, element] of remoteAudioElementsRef.current) {
        if (key.endsWith(`:${track.sid}`) || !element.isConnected) {
          element.remove();
          remoteAudioElementsRef.current.delete(key);
        }
      }
      return;
    }
    for (const element of remoteAudioElementsRef.current.values()) {
      element.remove();
    }
    remoteAudioElementsRef.current.clear();
  }, []);

  const attachRemoteAudio = useCallback((track: RemoteTrack, participant: Participant) => {
    if (track.kind !== Track.Kind.Audio) return;
    // security-review AUTHZ-006 follow-up: audio plays only from an audio
    // source — never a microphone published as Camera / ScreenShare.
    if (!isTrackKindAllowedForSource(track.kind, track.source)) return;
    const key = `${participant.identity}:${track.sid}`;
    if (remoteAudioElementsRef.current.has(key)) return;
    const element = track.attach();
    element.autoplay = true;
    element.dataset.livekitRemoteAudio = key;
    // CRITICAL: do NOT use display:none — many browsers refuse to play
    // audio elements that are display:none or inside a display:none
    // parent. Use absolute positioning with zero size + zero opacity
    // instead. The element stays in the DOM and plays, but is invisible.
    element.style.cssText = 'position:absolute;width:0;height:0;opacity:0;pointer-events:none';
    // beta-review: re-apply the saved per-user volume on every attach
    // (rejoin / reconnect used to reset it to 100% while the slider
    // still showed the saved value).
    element.volume = storedRemoteVolume(participant.identity);
    remoteAudioContainerRef.current?.appendChild(element);
    remoteAudioElementsRef.current.set(key, element);
    // Autoplay can still be refused (Safari, no prior gesture): surface it
    // instead of silently playing nothing.
    void element.play?.()?.catch(() => setAudioBlocked(true));
  }, []);

  /** Remove every remote audio element that belongs to `identity`. */
  const detachParticipantAudio = useCallback((identity: string) => {
    for (const [key, element] of remoteAudioElementsRef.current) {
      if (key.startsWith(`${identity}:`)) {
        element.remove();
        remoteAudioElementsRef.current.delete(key);
      }
    }
  }, []);

  // 1. Mint/rebind guest session once on mount. The lobby page's server
  //    component already validates the session and redirects to /login if
  //    missing - but the LiveKit token endpoint requires the cookie and
  //    we want a fresh /api/auth/guest GET to surface the uid without a
  //    page reload after first creation.
  //    The settled guest also goes into `guestRef` at once: a click that
  //    lands between the lookup settling and React committing `setGuest`
  //    must not read a stale null.
  const startSessionLookup = useCallback((isCancelled: () => boolean): Promise<Guest | null> => {
    const cancelled = isCancelled;
    const lookup = (async (): Promise<Guest | null> => {
      try {
        const probe = await fetch('/api/auth/guest', {
          method: 'GET',
          credentials: 'same-origin',
        });
        if (probe.ok) {
          const data = (await probe.json()) as { guest: Guest };
          guestRef.current = data.guest;
          if (!cancelled()) setGuest(data.guest);
          return data.guest;
        }
        const res = await fetch('/api/auth/guest', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          // The guest route's schema is strict and names this field
          // `displayNameSeed`; `displayName` made every request carrying a
          // name fail with 400.
          body: JSON.stringify({ displayNameSeed: localDisplayName || undefined }),
        });
        // A captcha refusal is not a failure to show: ask the person once,
        // in a dialog, instead of retrying behind their back. The ref is
        // set too: a click waiting on this lookup reads it before React
        // has re-rendered.
        if (await readCaptchaRefusal(res)) {
          if (!cancelled()) {
            guestCheckRef.current = 'open';
            setGuestCheck('open');
          }
          return null;
        }
        if (!res.ok) throw new VoiceNoticeError({ key: 'lobby.voice.error.sessionFailed', params: { status: res.status } });
        const data = (await res.json()) as { guest: Guest };
        guestRef.current = data.guest;
        if (!cancelled()) setGuest(data.guest);
        return data.guest;
      } catch (err) {
        if (!cancelled()) setError(noticeFromError(err));
        return null;
      }
    })();
    sessionLookupRef.current = lookup;
    void lookup.finally(() => {
      if (sessionLookupRef.current === lookup) sessionLookupRef.current = null;
    });
    return lookup;
  }, [localDisplayName]);

  useEffect(() => {
    let cancelled = false;
    void startSessionLookup(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [startSessionLookup]);

  /**
   * The session the in-flight lookup settles on. Follows a newer lookup
   * that replaced it while waiting (the display name changed, or React
   * re-ran the effect).
   */
  const awaitSessionLookup = useCallback(async (): Promise<Guest | null> => {
    let pending = sessionLookupRef.current;
    let settled: Guest | null = null;
    while (pending) {
      settled = await pending;
      const latest = sessionLookupRef.current;
      if (!latest || latest === pending) break;
      pending = latest;
    }
    return settled;
  }, []);

  // Keep text-only lobby sessions present in Redis. The server render writes
  // an initial snapshot, but without a client heartbeat it expires after 90s.
  useEffect(() => {
    if (!guest?.uid || activeChannelId || !activeTextChannelId) return;
    let cancelled = false;
    const postOnline = async () => {
      if (cancelled) return;
      try {
        await fetch('/api/presence', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            serverId,
            channelId: activeTextChannelId,
            status: presenceStatusRef.current,
          }),
        });
      } catch {
        // The next heartbeat retries; Redis TTL handles abandoned tabs.
      }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void postOnline(); };
    void postOnline();
    const interval = window.setInterval(postOnline, ONLINE_HEARTBEAT_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', postOnline);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', postOnline);
    };
  }, [activeChannelId, activeTextChannelId, guest?.uid, serverId]);

  const collectParticipants = useCallback((room: Room) => {
    const list = [room.localParticipant, ...Array.from(room.remoteParticipants.values())];
    setParticipants(list.map((p) => participantToView(p, knownNamesRef.current, unknownNameRef.current)));
  }, []);

  const stopHeartbeat = useCallback(() => {
    if (heartbeatRef.current) {
      clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
    lastBandwidthBytesRef.current = 0;
  }, []);

  /**
   * Samples RTC stats from all local + remote audio/video tracks and
   * returns the byte delta since the previous call. Uses the public
   * `getRTCStatsReport()` API (the legacy `Room.getStats()` never existed
   * in livekit-client and failed typecheck). The first call establishes
   * a baseline and returns 0.
   */
  const sampleBandwidth = useCallback(async (): Promise<number> => {
    const room = roomRef.current;
    if (!room) return 0;

    let totalBytes = 0;
    const tracks: Array<LocalTrack | RemoteTrack> = [];

    // Local published tracks → outbound-rtp (bytesSent).
    for (const pub of room.localParticipant.audioTrackPublications.values()) {
      if (pub.track) tracks.push(pub.track as LocalTrack);
    }
    for (const pub of room.localParticipant.videoTrackPublications.values()) {
      if (pub.track) tracks.push(pub.track as LocalTrack);
    }
    // Remote subscribed tracks → inbound-rtp (bytesReceived).
    for (const participant of room.remoteParticipants.values()) {
      for (const pub of participant.audioTrackPublications.values()) {
        if (pub.track) tracks.push(pub.track);
      }
      for (const pub of participant.videoTrackPublications.values()) {
        if (pub.track) tracks.push(pub.track);
      }
    }

    for (const track of tracks) {
      try {
        const report = await track.getRTCStatsReport();
        if (!report) continue;
        for (const stats of report.values()) {
          const record = stats as Record<string, unknown>;
          // outbound-rtp carries bytesSent (local publishers);
          // inbound-rtp carries bytesReceived (remote subscribers).
          if (typeof record.bytesSent === 'number') {
            totalBytes += record.bytesSent;
          } else if (typeof record.bytesReceived === 'number') {
            totalBytes += record.bytesReceived;
          }
        }
      } catch {
        // A single track failing to report is non-fatal.
      }
    }

    const previous = lastBandwidthBytesRef.current;
    lastBandwidthBytesRef.current = totalBytes;
    // First sample (previous === 0) establishes the baseline → no delta.
    // A counter reset (totalBytes < previous, e.g. reconnect) → no delta.
    return previous > 0 && totalBytes > previous ? totalBytes - previous : 0;
  }, []);

  const startHeartbeat = useCallback(
    (channelId: string) => {
      stopHeartbeat();
      const post = async () => {
        try {
          const body: Record<string, unknown> = {
            serverId,
            channelId,
            status: presenceStatusRef.current,
          };
          // Piggyback the bandwidth delta on the heartbeat. The first
          // heartbeat after connect establishes the RTC stats baseline
          // and sends no delta; subsequent ones report real deltas.
          const bandwidthDelta = await sampleBandwidth();
          if (bandwidthDelta > 0) {
            body.bandwidthDeltaBytes = bandwidthDelta;
          }
          const response = await fetch('/api/presence', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          if (!response.ok) throw new Error(`Presence heartbeat failed: ${response.status}`);
        } catch {
          // Swallow - a single missed heartbeat is fine; the 90s TTL
          // handles long disconnects server-side.
        }
      };
      void post();
      heartbeatRef.current = setInterval(post, HEARTBEAT_INTERVAL_MS);
    },
    [serverId, stopHeartbeat, sampleBandwidth]
  );


  const connectTokenRef = useRef(0);

  const connectToChannel = useCallback(
    /**
     * `automatic`: a return nobody clicked for (after a reload, or when the
     * network comes back). It joins with the microphone off — nothing is
     * sent until the person unmutes.
     */
    async (channelId: string, { automatic = false }: { automatic?: boolean } = {}) => {
      if (activeChannelId === channelId && roomRef.current) return;
      if (!guest?.uid && !guestRef.current?.uid) {
        let ready = false;
        // An earlier lookup failed and nothing is in flight: look again on
        // this click, so "try again" really can work without a reload. (Not
        // while the bot check is open or was closed: that path asks itself.)
        if (!sessionLookupRef.current && guestCheckRef.current === 'closed') {
          void startSessionLookup(() => false);
        }
        if (sessionLookupRef.current) {
          // Clicked right after the lobby loaded, while the session lookup
          // is still in flight: show this channel connecting and wait for
          // the lookup, instead of calling an early click an error.
          const waitToken = ++connectTokenRef.current;
          setActiveChannelId(channelId);
          setConnecting(true);
          setError(null);
          const settled = await awaitSessionLookup();
          // Another click, or a disconnect, took over while we waited.
          if (connectTokenRef.current !== waitToken) return;
          ready = !!settled?.uid;
          if (!ready) {
            setActiveChannelId(null);
            setConnecting(false);
          }
        }
        if (!ready) {
          // The bot check is on screen: it is already asking the person.
          if (guestCheckRef.current === 'open') return;
          // An automatic return never reopens a bot check the person closed.
          if (automatic && guestCheckRef.current === 'dismissed') return;
          // The session waits on the bot check the person closed: offer it again.
          if (guestCheckRef.current === 'dismissed') {
            setGuestCheck('open');
            return;
          }
          // A failed lookup has already said why; keep that message.
          setError((current) => current ?? { key: 'lobby.voice.error.sessionNotReady' });
          return;
        }
      }

      // Race guard: increment a token; if a newer connect call started
      // before we finish, bail out so we don't orphan rooms.
      const myToken = ++connectTokenRef.current;

      // Switching channel ends the way back to the old one.
      if (readVoiceResume()?.channelId !== channelId) clearVoiceResume();
      setResumeOffer((offer) => (offer && offer.channelId !== channelId ? null : offer));

      // Tear down any existing room first.
      if (roomRef.current) {
        try {
          await roomRef.current.disconnect();
        } catch {
          /* swallow */
        }
        roomRef.current = null;
      }
      stopHeartbeat();

      // Check if a newer connect call superseded us during the disconnect.
      if (connectTokenRef.current !== myToken) return;

      setActiveChannelId(channelId);
      setConnecting(true);
      setError(null);
      setParticipants([]);
      setMicEnabled(false);
      // A block belongs to the room it was granted for.
      resetPublishState();

      try {
        const voicePrefs = await loadVoicePreferences();
        if (connectTokenRef.current !== myToken) return; // superseded
        const res = await fetch('/api/livekit/token', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ serverId, channelId, displayName: localDisplayName }),
        });
        if (connectTokenRef.current !== myToken) return; // superseded
        if (res.status === 401) {
          throw new VoiceNoticeError({ key: 'lobby.voice.error.sessionExpired' });
        }
        if (!res.ok) {
          const detail = (await res.json().catch(() => ({}))) as { error?: string };
          // Refused (a voice block, a lost permission…), not dropped:
          // there is nothing to go back to.
          if (voiceResumeClearsOnRefusal(res.status, detail)) dropVoiceResume();
          // EMAIL.md §4.2: no voice token without a verified email. Said in
          // the viewer's language; the shared status locks the channel list.
          if (handleEmailUnverified(res.status, detail)) {
            throw new VoiceNoticeError({ key: 'emailVerification.restricted.action.voice' });
          }
          // Removed for a mislabelled track and blocked for a while: say so
          // in the viewer's language, with how long is left.
          const blockedNotice = voiceBlockedNotice(detail);
          if (blockedNotice) throw new VoiceNoticeError(blockedNotice);
          if (res.status === 403) throw new VoiceNoticeError({ key: 'lobby.voice.error.joinForbidden' });
          if (res.status === 409) throw new VoiceNoticeError({ key: 'lobby.voice.error.roomFull' });
          if (res.status === 429) throw new VoiceNoticeError({ key: 'lobby.voice.error.rateLimited' });
          throw new VoiceNoticeError({ key: 'lobby.voice.error.tokenFailed', params: { status: res.status } });
        }
        const token = (await res.json()) as TokenResponse;

        // LiveKit's own reconnecting goes on for about two minutes (its
        // default gives up after ~45 s) — long enough for a lift or a tunnel.
        const room = new Room({ adaptiveStream: true, dynacast: true, reconnectPolicy: new VoiceReconnectPolicy() });
        roomRef.current = room;

        const applyDefaultSubscription = (publication: RemoteTrackPublication) => {
          // security-review AUTHZ-006 follow-up: LiveKit only checks the
          // SOURCE a track claims, so a server-muted member could publish
          // their microphone as Camera / ScreenShare. A track whose kind
          // does not match its source is never subscribed (or played).
          if (!isRemotePublicationAllowed(publication)) {
            publication.setSubscribed(false);
            return;
          }
          const isScreenShare =
            publication.source === Track.Source.ScreenShare ||
            publication.source === Track.Source.ScreenShareAudio;
          publication.setSubscribed(!isScreenShare);
          // beta-review: a deafened user must stay deaf for audio that
          // appears after they deafened (new joiner, first unmute, reconnect).
          if (publication.kind === Track.Kind.Audio && deafenRef.current) {
            publication.setEnabled(false);
          }
        };
        const syncLocalMic = () => {
          if (roomRef.current !== room) return;
          const next = livePublishState(room, publishStateRef.current, joinBlockReasonRef.current);
          setPublishState(next);
          setMicEnabled(localMicOn(room));
          if (next.block === 'none') {
            // Lifted mid-call: drop a "muted" / "timed out" notice that no
            // longer holds (any other message stays).
            setError((current) =>
              current === TIMED_OUT_NOTICE || current === SERVER_MUTED_NOTICE ? null : current
            );
          }
          if (next.block === 'all') {
            // security-review AUTHZ-006: a timeout mid-call withholds the
            // camera and screen share too. The server silences those tracks;
            // turn them off here so the controls and tiles stop showing
            // them live and the disabled buttons do not strand them "on".
            if (room.localParticipant.isCameraEnabled) {
              void room.localParticipant.setCameraEnabled(false).catch(() => {});
            }
            if (room.localParticipant.getTrackPublication(Track.Source.ScreenShare)) {
              void room.localParticipant.setScreenShareEnabled(false).catch(() => {});
            }
            setCameraEnabled(false);
            setScreenShareEnabled(false);
          }
        };

        room.on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) => {
          if (connectTokenRef.current !== myToken) return;
          setConnectionState(state);
        });
        room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
          if (roomRef.current !== room) return;
          roomRef.current = null;
          // beta-review: say WHY (another tab took over, moderator removal…)
          // instead of silently dropping the call panel.
          const notice = disconnectReasonNotice(reason);
          if (notice) setError(notice);
          resetPublishState();
          setAudioBlocked(false);
          detachRemoteAudio();
          stopHeartbeat();
          setActiveChannelId(null);
          setParticipants([]);
          setMicEnabled(false);
          setCameraEnabled(false);
          setScreenShareEnabled(false);
          setJoinedScreenShares(new Set());
          setDeafenEnabled(false);
          setConnectionState(ConnectionState.Disconnected);
          // Another tab took over, a moderator removed us, the room is gone:
          // coming back on our own would undo that. Anything else offers
          // the way back (lib/voice-resume.ts).
          if (voiceResumeClearsOnDisconnect(reason)) dropVoiceResume();
          else offerVoiceResume();
        });
        room.on(RoomEvent.ParticipantConnected, () => collectParticipants(room));
        // A name that arrives or changes after the participant joined.
        room.on(RoomEvent.ParticipantNameChanged, () => collectParticipants(room));
        room.on(RoomEvent.ParticipantDisconnected, (participant) => {
          detachParticipantAudio(participant.identity);
          collectParticipants(room);
        });
        room.on(RoomEvent.ActiveSpeakersChanged, () => collectParticipants(room));
        // beta-review: the footer's mic state follows the ACTUAL local
        // publication (a moderator mute used to leave it showing "on").
        room.on(RoomEvent.TrackMuted, (_publication, participant) => {
          if (participant.isLocal) syncLocalMic();
          collectParticipants(room);
        });
        room.on(RoomEvent.TrackUnmuted, (_publication, participant) => {
          if (participant.isLocal) syncLocalMic();
          collectParticipants(room);
        });
        room.on(RoomEvent.ParticipantPermissionsChanged, (_previous, participant) => {
          if (participant.isLocal) syncLocalMic();
          collectParticipants(room);
        });
        room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
          if (roomRef.current === room) setAudioBlocked(!room.canPlaybackAudio);
        });
        room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
          // Checked again against the media that actually arrived.
          if (!isRemotePublicationAllowed(publication, track)) {
            publication.setSubscribed(false);
            return;
          }
          if (track.kind === Track.Kind.Audio && deafenRef.current) publication.setEnabled(false);
          attachRemoteAudio(track, participant);
          queueMicrotask(() => {
            if (roomRef.current === room) collectParticipants(room);
          });
        });
        room.on(RoomEvent.TrackUnsubscribed, (track) => {
          detachRemoteAudio(track);
          collectParticipants(room);
        });
        room.on(RoomEvent.TrackPublished, (publication) => {
          applyDefaultSubscription(publication);
          collectParticipants(room);
        });
        room.on(RoomEvent.TrackUnpublished, (publication, participant) => {
          if (publication.source !== Track.Source.ScreenShare) {
            queueMicrotask(() => {
              if (roomRef.current === room) collectParticipants(room);
            });
            return;
          }
          setJoinedScreenShares((current) => {
            if (!current.has(participant.identity)) return current;
            const next = new Set(current);
            next.delete(participant.identity);
            return next;
          });
          queueMicrotask(() => {
            if (roomRef.current === room) collectParticipants(room);
          });
        });
        room.on(RoomEvent.LocalTrackPublished, (publication) => {
          if (publication.source === Track.Source.Microphone) syncLocalMic();
          if (publication.source === Track.Source.Camera) setCameraEnabled(true);
          if (publication.source === Track.Source.ScreenShare) setScreenShareEnabled(true);
          queueMicrotask(() => {
            if (roomRef.current === room) collectParticipants(room);
          });
        });
        room.on(RoomEvent.LocalTrackUnpublished, (publication) => {
          if (publication.source === Track.Source.Microphone) syncLocalMic();
          if (publication.source === Track.Source.Camera) setCameraEnabled(false);
          if (publication.source === Track.Source.ScreenShare) {
            setScreenShareEnabled(false);
            setJoinedScreenShares((current) => {
              const next = new Set(current);
              next.delete(room.localParticipant.identity);
              return next;
            });
          }
          queueMicrotask(() => {
            if (roomRef.current === room) collectParticipants(room);
          });
        });

        // VOICE-001: apply the server-issued ephemeral TURN servers so
        // ICE can fall back to coturn (direct/STUN still tried first).
        await room.connect(resolveBrowserLiveKitUrl(token.livekitUrl, livekitUrl), token.token, {
          autoSubscribe: false,
          ...(token.iceServers?.length
            ? { rtcConfig: { iceServers: token.iceServers } }
            : {}),
        });
        if (connectTokenRef.current !== myToken) {
          // Superseded — clean up the room we just connected.
          void room.disconnect();
          return;
        }
        for (const participant of room.remoteParticipants.values()) {
          for (const publication of participant.trackPublications.values()) {
            applyDefaultSubscription(publication);
          }
        }
        // Apply server-side voice policy on top of the user preference.
        // requirePushToTalk forces PTT regardless of the user's inputMode;
        // startMuted forces the mic off on join. Both compose naturally
        // (PTT also starts muted until the key is held).
        const serverRequiresPTT = token.serverVoiceSettings?.requirePushToTalk ?? false;
        const serverStartMuted = token.serverVoiceSettings?.startMuted ?? false;
        screenSharePolicyRef.current = {
          maxHeight: token.serverVoiceSettings?.maxScreenShareHeight ?? 1080,
          maxFps: token.serverVoiceSettings?.maxScreenShareFps ?? 30,
        };
        setScreenSharePolicy(screenSharePolicyRef.current);
        const effectiveInputMode = serverRequiresPTT ? 'push_to_talk' : voicePrefs.inputMode;
        effectiveInputModeRef.current = effectiveInputMode;
        // security-review AUTHZ-006 follow-up: a timed-out member is granted
        // canPublish:false and an empty source list. The token now says so
        // (serverMuted covers the timeout, the reason tells them apart), and
        // the grant check reads canPublish, so a blocked member never
        // reaches setMicrophoneEnabled(true) and its device error.
        const tokenBlockReason: PublishBlockedReason | null =
          token.serverVoiceSettings?.publishBlockedReason
          ?? (token.serverVoiceSettings?.serverMuted === true ? 'server_mute' : null);
        joinBlockReasonRef.current = tokenBlockReason;
        const joinBlock = publishBlockAtJoin(tokenBlockReason, room.localParticipant.permissions);
        const joinPublishState: PublishState = {
          block: joinBlock,
          reason: resolvePublishBlockReason(joinBlock, tokenBlockReason),
        };
        setPublishState(joinPublishState);
        // A timeout also switches off the camera and screen share; say why
        // up front instead of leaving three dead buttons unexplained.
        if (joinPublishState.reason === 'timeout') setError(TIMED_OUT_NOTICE);
        const moderatorMuted = joinBlock !== 'none';
        const shouldStartMic =
          !automatic && !moderatorMuted && !serverStartMuted && effectiveInputMode === 'voice_activity';
        voicePrefsRef.current = voicePrefs;
        setAudioBlocked(!room.canPlaybackAudio);
        // beta-review: output device preference applies to the call, not
        // only to the settings test page (Chromium; others use the default).
        if (voicePrefs.outputDeviceId && voicePrefs.outputDeviceId !== 'default' && supportsAudioOutputSelection()) {
          void room.switchActiveDevice('audiooutput', voicePrefs.outputDeviceId).catch(() => {});
        }
        // beta-review: a microphone problem (permission denied, no device,
        // unplugged saved device, device busy) no longer aborts the whole
        // join — retry on the default device, else stay connected
        // listen-only with a readable message.
        if (shouldStartMic) {
          try {
            await room.localParticipant.setMicrophoneEnabled(true, audioCaptureOptions(voicePrefs));
          } catch (micErr) {
            const retryDefault = voicePrefs.inputDeviceId && voicePrefs.inputDeviceId !== 'default';
            let recovered = false;
            if (retryDefault) {
              try {
                await room.localParticipant.setMicrophoneEnabled(true, {
                  ...audioCaptureOptions(voicePrefs),
                  deviceId: undefined,
                });
                recovered = true;
              } catch {
                /* fall through to listen-only */
              }
            }
            if (!recovered) setError(microphoneErrorNotice(micErr, true));
          }
        }
        if (connectTokenRef.current !== myToken || roomRef.current !== room) return;
        setMicEnabled(localMicOn(room));
        collectParticipants(room);
        startHeartbeat(channelId);
      } catch (err) {
        if (connectTokenRef.current !== myToken) return; // superseded
        const failedRoom = roomRef.current;
        if (failedRoom) void failedRoom.disconnect();
        setError(noticeFromError(err));
        setActiveChannelId(null);
        roomRef.current = null;
        stopHeartbeat();
      } finally {
        if (connectTokenRef.current === myToken) {
          setConnecting(false);
        }
      }
    },
    [
      activeChannelId,
      guest?.uid,
      awaitSessionLookup,
      startSessionLookup,
      serverId,
      livekitUrl,
      localDisplayName,
      collectParticipants,
      startHeartbeat,
      stopHeartbeat,
      attachRemoteAudio,
      detachRemoteAudio,
      detachParticipantAudio,
      loadVoicePreferences,
      setPublishState,
      resetPublishState,
      dropVoiceResume,
      offerVoiceResume,
    ]
  );

  const disconnect = useCallback(async () => {
    const r = roomRef.current;
    ++connectTokenRef.current;
    roomRef.current = null;
    // Left on purpose: nothing to come back to after a reload.
    dropVoiceResume();
    stopHeartbeat();
    setActiveChannelId(null);
    // A connect this cancels (still fetching a token, or waiting for the
    // session) returns without clearing it.
    setConnecting(false);
    setParticipants([]);
    setJoinedScreenShares(new Set());
    setMicEnabled(false);
    setCameraEnabled(false);
    setScreenShareEnabled(false);
    setDeafenEnabled(false);
    resetPublishState();
    setAudioBlocked(false);
    micBeforeDeafenRef.current = null;
    // Leaving voice drops the video grid, but not a conversation or an
    // activity the user is in the middle of reading.
    setMainViewMode((mode) => (mode === 'voice' ? 'chat' : mode));
    setConnectionState(ConnectionState.Disconnected);
    setError(null);
    if (!r) return;
    try {
      await r.disconnect();
    } catch {
      /* swallow */
    }
  }, [stopHeartbeat, resetPublishState, dropVoiceResume]);

  const toggleMic = useCallback(async () => {
    const r = roomRef.current;
    if (!r) return;
    // beta-review: derive from the real publication (not render state) so
    // the callback is stable and a moderator mute cannot desync it; muting
    // no longer waits for a settings round-trip.
    const next = !localMicOn(r);
    if (next) {
      // security-review AUTHZ-006 follow-up: canPublish:false (a timeout)
      // blocks the mic as surely as a server mute — show why, and never
      // ask the browser for a device the grant would refuse.
      const state = livePublishState(r, publishStateRef.current, joinBlockReasonRef.current);
      if (state.block !== 'none') {
        setPublishState(state);
        setError(publishBlockedNotice(state.reason));
        return;
      }
    }
    try {
      const prefs = next ? await loadVoicePreferences() : voicePrefsRef.current;
      try {
        await r.localParticipant.setMicrophoneEnabled(next, audioCaptureOptions(prefs));
      } catch (err) {
        // A saved-but-unplugged input device: fall back to the default.
        if (!next || !prefs.inputDeviceId || prefs.inputDeviceId === 'default') throw err;
        await r.localParticipant.setMicrophoneEnabled(true, { ...audioCaptureOptions(prefs), deviceId: undefined });
      }
      setError(null);
    } catch (err) {
      setError(microphoneErrorNotice(err, false));
    }
    setMicEnabled(localMicOn(r));
    collectParticipants(r);
  }, [collectParticipants, loadVoicePreferences, setPublishState]);

  /**
   * True (and the reason shown) when the grant allows nothing at all — a
   * keyboard shortcut reaches the toggles even while the buttons are
   * disabled (security-review AUTHZ-006 follow-up). Turning something OFF
   * is always allowed.
   */
  const refusePublishing = useCallback((room: Room): boolean => {
    const state = livePublishState(room, publishStateRef.current, joinBlockReasonRef.current);
    if (state.block !== 'all') return false;
    setPublishState(state);
    setError(publishBlockedNotice(state.reason));
    return true;
  }, [setPublishState]);

  const toggleCamera = useCallback(async () => {
    const r = roomRef.current;
    if (!r) return;
    const next = !cameraEnabled;
    if (next && refusePublishing(r)) return;
    try {
      const prefs = await loadVoicePreferences();
      await r.localParticipant.setCameraEnabled(next, cameraCaptureOptions(prefs));
      setCameraEnabled(next);
      setError(null);
      if (next) setMainViewMode('voice');
      collectParticipants(r);
    } catch (err) {
      setError(mediaErrorNotice(err, 'camera'));
    }
  }, [cameraEnabled, collectParticipants, loadVoicePreferences, refusePublishing]);

  const toggleScreenShare = useCallback(async () => {
    const r = roomRef.current;
    if (!r) return;
    const next = !screenShareEnabled;
    if (next && refusePublishing(r)) return;
    try {
      const prefs = await loadVoicePreferences();
      await r.localParticipant.setScreenShareEnabled(next, screenShareOptions(prefs, screenSharePolicyRef.current));
      setScreenShareEnabled(next);
      setError(null);
      if (next) setMainViewMode('voice');
      collectParticipants(r);
    } catch (err) {
      setError(mediaErrorNotice(err, 'screen'));
    }
  }, [screenShareEnabled, collectParticipants, loadVoicePreferences, refusePublishing]);

  const setScreenSharePreference = useCallback(async (quality: ScreenQuality, fps: ScreenFps) => {
    const next = { ...voicePrefsRef.current, screenQuality: quality, screenFps: fps };
    voicePrefsRef.current = next;
    setScreenSharePreferenceState({ quality, fps });
    // The choice applies to this call at once; saving it for next time is
    // best effort. It used to throw an English error that every caller
    // dropped as an unhandled rejection.
    try {
      const response = await fetch('/api/settings/me', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audio: next }),
      });
      return response.ok;
    } catch {
      return false;
    }
  }, []);

  const toggleDeafen = useCallback(() => {
    const r = roomRef.current;
    if (!r) return;
    const next = !deafenRef.current;
    deafenRef.current = next;
    applyRemoteAudio(r, !next);
    setDeafenEnabled(next);
    // beta-review: deafen also mutes the microphone (a deafened user
    // assumes they are not being heard); undeafen restores what they had.
    if (next) {
      const wasOn = localMicOn(r);
      micBeforeDeafenRef.current = wasOn;
      if (wasOn) {
        void r.localParticipant.setMicrophoneEnabled(false)
          .then(() => setMicEnabled(localMicOn(r)))
          .catch(() => {});
      }
      return;
    }
    const restore = micBeforeDeafenRef.current;
    micBeforeDeafenRef.current = null;
    if (restore && !isMicrophoneRevoked(r) && effectiveInputModeRef.current === 'voice_activity') {
      void r.localParticipant.setMicrophoneEnabled(true, audioCaptureOptions(voicePrefsRef.current))
        .then(() => setMicEnabled(localMicOn(r)))
        .catch((err) => setError(microphoneErrorNotice(err, false)));
    }
  }, [applyRemoteAudio]);

  useEffect(() => {
    const handleVoiceTest = (event: Event) => {
      const detail = (event as CustomEvent<{ kind: VoiceTestKind; active: boolean }>).detail;
      const room = roomRef.current;
      if (!room || !detail) return;

      if (detail.active) {
        if (voiceTestRestoreRef.current) return;
        voiceTestRestoreRef.current = { kind: detail.kind, micEnabled, deafenEnabled };
        applyRemoteAudio(room, false);
        setDeafenEnabled(true);
        if (detail.kind === 'microphone') {
          void room.localParticipant.setMicrophoneEnabled(false).then(() => {
            setMicEnabled(false);
            collectParticipants(room);
          }).catch((err) => setError(microphoneErrorNotice(err, false)));
        }
        return;
      }

      const restore = voiceTestRestoreRef.current;
      if (!restore || restore.kind !== detail.kind) return;
      voiceTestRestoreRef.current = null;
      applyRemoteAudio(room, !restore.deafenEnabled);
      setDeafenEnabled(restore.deafenEnabled);
      if (restore.kind === 'microphone') {
        void room.localParticipant.setMicrophoneEnabled(
          restore.micEnabled,
          audioCaptureOptions(voicePrefsRef.current)
        ).then(() => {
          setMicEnabled(restore.micEnabled);
          collectParticipants(room);
        }).catch((err) => setError(microphoneErrorNotice(err, false)));
      }
    };

    window.addEventListener(VOICE_TEST_STATE_EVENT, handleVoiceTest);
    return () => window.removeEventListener(VOICE_TEST_STATE_EVENT, handleVoiceTest);
  }, [applyRemoteAudio, collectParticipants, deafenEnabled, micEnabled]);

  // Latest shortcut actions for the keybind listener, which is bound ONCE
  // per connection (see below).
  const shortcutActionsRef = useRef({ toggleMic, toggleDeafen, toggleCamera, toggleScreenShare });
  shortcutActionsRef.current = { toggleMic, toggleDeafen, toggleCamera, toggleScreenShare };
  const pttDesiredRef = useRef(false);
  const pttApplyingRef = useRef(false);
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;

  useEffect(() => {
    if (connectionState !== ConnectionState.Connected || !activeChannelId) return;

    // beta-review: this effect used to depend on toggleMic → micEnabled, so
    // opening the mic on PTT re-ran it and the cleanup released the key
    // while it was still held (the listener heard nothing). Listeners are
    // now bound once per connection and read the latest actions from a
    // ref, and the mic follows the DESIRED PTT state through a
    // single-flight loop, so a fast press/release can never leave it open.
    let held = false;
    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };
    const applyPushToTalk = async () => {
      if (pttApplyingRef.current) return;
      pttApplyingRef.current = true;
      try {
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const r = roomRef.current;
          // Honor the effective input mode — which may be forced to
          // push_to_talk by the server's requirePushToTalk policy.
          if (!r || effectiveInputModeRef.current !== 'push_to_talk') return;
          const want = pttDesiredRef.current && !isMicrophoneRevoked(r) && !deafenRef.current;
          if (localMicOn(r) === want) return;
          await r.localParticipant.setMicrophoneEnabled(want, audioCaptureOptions(voicePrefsRef.current));
          setMicEnabled(localMicOn(r));
          collectParticipants(r);
        }
      } catch (err) {
        setError(microphoneErrorNotice(err, false));
      } finally {
        // Presses/releases that arrive while a call is in flight are picked
        // up by the loop's next iteration (it re-reads the desired state).
        pttApplyingRef.current = false;
      }
    };
    const setPushToTalk = (pressed: boolean) => {
      pttDesiredRef.current = pressed;
      void applyPushToTalk();
    };
    const release = () => {
      if (!held) return;
      held = false;
      setPushToTalk(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || isEditableTarget(event.target)) return;
      const binds = keybindPrefsRef.current;
      if (event.code === binds.pushToTalk.code && effectiveInputModeRef.current === 'push_to_talk') {
        held = true;
        event.preventDefault();
        setPushToTalk(true);
        return;
      }
      // Shortcuts are single keys — never hijack browser/OS combinations
      // (Ctrl+V, Ctrl+S, Ctrl+D …).
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const actions = shortcutActionsRef.current;
      const action = (
        [
          ['toggleMute', actions.toggleMic],
          ['toggleDeafen', actions.toggleDeafen],
          ['toggleCamera', actions.toggleCamera],
          ['toggleScreenShare', actions.toggleScreenShare],
        ] as const
      ).find(([name]) => event.code === binds[name].code);
      if (!action) return;
      event.preventDefault();
      void action[1]();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== keybindPrefsRef.current.pushToTalk.code || !held) return;
      event.preventDefault();
      release();
    };
    // Losing focus while holding the key swallows the keyup — treat it as
    // a release instead of leaving an open mic.
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') release();
    };

    // Desktop shell (Tauri) PTT events — the shell forwards the global
    // Ctrl+Space hotkey as a postMessage since the top-level webview
    // navigation replaced the old iframe + shell.js listener.
    const onShellMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data as { type?: string; pressed?: boolean; action?: string } | null;
      if (!data) return;
      if (data.type === 'lobbyforge:ptt') {
        setPushToTalk(data.pressed === true);
        return;
      }
      // Desktop global shortcuts (Ctrl+Shift+M / Ctrl+Shift+D / Ctrl+,).
      if (data.type === 'lobbyforge:shortcut') {
        const actions = shortcutActionsRef.current;
        if (data.action === 'toggleMute') void actions.toggleMic();
        else if (data.action === 'toggleDeafen') actions.toggleDeafen();
        else if (data.action === 'openSettings') routerRef.current.push('/settings/voice-video');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('message', onShellMessage);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('message', onShellMessage);
      held = false;
      if (pttDesiredRef.current) setPushToTalk(false);
    };
  }, [activeChannelId, collectParticipants, connectionState]);

  /**
   * Look up a remote participant's camera track. Used by the video tile
   * to attach `<video>` directly to the LiveKit track without going
   * through `@livekit/components-react`.
   */
  const getParticipantCameraTrack = useCallback((identity: string): MediaStreamTrack | null => {
    const r = roomRef.current;
    if (!r) return null;
    if (identity === r.localParticipant.identity) {
      for (const pub of r.localParticipant.videoTrackPublications.values()) {
        if (pub.track && pub.source === Track.Source.Camera) return pub.track.mediaStreamTrack;
      }
      return null;
    }
    const p = r.remoteParticipants.get(identity);
    if (!p) return null;
    for (const pub of p.videoTrackPublications.values()) {
      if (pub.track && pub.source === Track.Source.Camera) return pub.track.mediaStreamTrack;
    }
    return null;
  }, []);

  /**
   * Same as `getParticipantCameraTrack` but for screen-share tracks.
   * Used by the large pinned tile when someone is sharing their screen.
   */
  const getParticipantScreenShareTrack = useCallback((identity: string): MediaStreamTrack | null => {
    const r = roomRef.current;
    if (!r) return null;
    if (identity === r.localParticipant.identity) {
      for (const pub of r.localParticipant.videoTrackPublications.values()) {
        if (pub.track && pub.source === Track.Source.ScreenShare) return pub.track.mediaStreamTrack;
      }
      return null;
    }
    const p = r.remoteParticipants.get(identity);
    if (!p) return null;
    for (const pub of p.videoTrackPublications.values()) {
      if (pub.track && pub.source === Track.Source.ScreenShare) return pub.track.mediaStreamTrack;
    }
    return null;
  }, []);

  const isScreenShareJoined = useCallback((identity: string): boolean => {
    return joinedScreenShares.has(identity);
  }, [joinedScreenShares]);

  const joinScreenShare = useCallback(async (identity: string) => {
    const room = roomRef.current;
    if (!room) return;
    if (identity === room.localParticipant.identity) {
      setJoinedScreenShares((current) => new Set(current).add(identity));
      collectParticipants(room);
      return;
    }
    const participant = room.remoteParticipants.get(identity);
    if (!participant) return;
    for (const publication of participant.trackPublications.values()) {
      if (
        (publication.source === Track.Source.ScreenShare ||
          publication.source === Track.Source.ScreenShareAudio) &&
        // An audio track labelled ScreenShare stays unsubscribed.
        isRemotePublicationAllowed(publication)
      ) {
        publication.setSubscribed(true);
      }
    }
    setJoinedScreenShares((current) => new Set(current).add(identity));
    collectParticipants(roomRef.current!);
  }, [collectParticipants]);

  const leaveScreenShare = useCallback(async (identity: string) => {
    const room = roomRef.current;
    if (!room) return;
    if (identity === room.localParticipant.identity) {
      setJoinedScreenShares((current) => {
        const next = new Set(current);
        next.delete(identity);
        return next;
      });
      collectParticipants(room);
      return;
    }
    const participant = room.remoteParticipants.get(identity);
    if (!participant) return;
    for (const publication of participant.trackPublications.values()) {
      if (
        publication.source === Track.Source.ScreenShare ||
        publication.source === Track.Source.ScreenShareAudio
      ) {
        publication.setSubscribed(false);
      }
    }
    setJoinedScreenShares((current) => {
      const next = new Set(current);
      next.delete(identity);
      return next;
    });
    collectParticipants(roomRef.current!);
  }, [collectParticipants]);

  /**
   * Per-user volume control (Discord-style). Each remote participant's
   * audio element volume can be individually adjusted by the local user.
   * Stored in localStorage so it persists across sessions. Volume is 0..1.
   */
  const setRemoteVolume = useCallback((identity: string, volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    try {
      const key = `lf-vol-${identity}`;
      window.localStorage.setItem(key, String(clamped));
    } catch { /* localStorage disabled — non-fatal */ }
    // Apply to all audio elements for this participant
    for (const [key, element] of remoteAudioElementsRef.current) {
      if (key.startsWith(`${identity}:`)) {
        element.volume = clamped;
      }
    }
  }, []);

  const getRemoteVolume = useCallback((identity: string): number => {
    try {
      const key = `lf-vol-${identity}`;
      const stored = window.localStorage.getItem(key);
      return stored !== null ? Number(stored) : 1;
    } catch {
      return 1;
    }
  }, []);

  /** Must run from a user gesture (the "Enable audio" button). */
  const startAudio = useCallback(async () => {
    const r = roomRef.current;
    try {
      if (r) await r.startAudio();
    } catch {
      /* the button stays visible */
    }
    for (const element of remoteAudioElementsRef.current.values()) {
      void element.play?.()?.catch(() => {});
    }
    setAudioBlocked(r ? !r.canPlaybackAudio : false);
  }, []);

  // Unmount: tear down room + heartbeat.
  useEffect(() => {
    return () => {
      const r = roomRef.current;
      if (r) {
        void r.disconnect();
        roomRef.current = null;
      }
      detachRemoteAudio();
      stopHeartbeat();
    };
  }, [detachRemoteAudio, stopHeartbeat]);

  // Server switch: disconnect from the old LiveKit room + stop stale heartbeat.
  // Without this, switching communities via ?server=<id> keeps the old room
  // connected and the presence heartbeating the wrong server.
  const prevServerIdRef = useRef(serverId);
  useEffect(() => {
    if (prevServerIdRef.current !== serverId) {
      prevServerIdRef.current = serverId;
      const r = roomRef.current;
      if (r) {
        void r.disconnect();
        roomRef.current = null;
      }
      stopHeartbeat();
      lastBandwidthBytesRef.current = 0;
      setActiveChannelId(null);
      setParticipants([]);
      setMicEnabled(false);
      setCameraEnabled(false);
      setScreenShareEnabled(false);
      setDeafenEnabled(false);
      resetPublishState();
      setAudioBlocked(false);
      setConnectionState(ConnectionState.Disconnected);
      dropVoiceResume();
    }
  }, [serverId, stopHeartbeat, resetPublishState, dropVoiceResume]);

  // Reset camera/screen-share state on disconnect so the footer UI
  // doesn't show stale "on" state when the user reconnects.
  useEffect(() => {
    if (connectionState !== ConnectionState.Connected && !activeChannelId) {
      setCameraEnabled(false);
      setScreenShareEnabled(false);
      setDeafenEnabled(false);
    }
  }, [connectionState, activeChannelId]);

  // Apply deafen state to remote audio tracks. Only depends on
  // deafenEnabled — NOT participants — to avoid a potential render
  // loop (setEnabled → events → collectParticipants → setParticipants
  // → effect reruns).
  useEffect(() => {
    const r = roomRef.current;
    if (!r) return;
    applyRemoteAudio(r, !deafenEnabled);
  }, [deafenEnabled, applyRemoteAudio]);

  // ── Coming back to voice (docs/ACTIVITY_INTEGRITY_AND_RESILIENCE.md §3.2)

  // In the room — connected, or LiveKit still reconnecting — and not in
  // the middle of a join.
  const voiceLive = !!activeChannelId && !connecting && isInVoiceRoom(connectionState);

  // Remember the channel while this tab is in it, refreshed every 5 s (also
  // while LiveKit reconnects, so a drop it gives up on is still fresh), and
  // hold the voice lock: a duplicated tab must not come back into the same
  // room and kick this one out.
  useEffect(() => {
    if (!voiceLive || !activeChannelId) return;
    writeVoiceResume({ serverId, channelId: activeChannelId, channelName: channelNameFor(activeChannelId) ?? '' });
    setResumeOffer(null);
    retryArmedRef.current = { online: false, visible: false };
    if (!voiceLockRef.current) voiceLockRef.current = holdVoiceLock();
    const beat = setInterval(() => touchVoiceResume(), VOICE_RESUME_HEARTBEAT_MS);
    return () => {
      clearInterval(beat);
      // Out of the room (left, dropped, switching): another tab may go now.
      voiceLockRef.current?.release();
      voiceLockRef.current = null;
    };
  }, [voiceLive, activeChannelId, serverId, channelNameFor]);

  // The latest join, for the returns below (their listeners are bound once).
  const connectRef = useRef(connectToChannel);
  connectRef.current = connectToChannel;

  /**
   * Go back without a click: only with the voice lock (no other tab of
   * this browser is in voice) and with the microphone off. True when it
   * joined.
   */
  const returnToVoice = useCallback(async (): Promise<boolean> => {
    const saved = readVoiceResume();
    if (!saved || saved.serverId !== serverId) {
      setResumeOffer(null);
      return false;
    }
    const lock = await tryAcquireVoiceLock();
    if (!lock) {
      // Another tab is in voice now: this one stays out and stops offering.
      dropVoiceResume();
      return false;
    }
    voiceLockRef.current?.release();
    voiceLockRef.current = lock;
    await connectRef.current(saved.channelId, { automatic: true });
    if (roomRef.current) return true;
    if (voiceLockRef.current === lock) voiceLockRef.current = null;
    lock.release();
    return false;
  }, [serverId, dropVoiceResume]);
  const returnToVoiceRef = useRef(returnToVoice);
  returnToVoiceRef.current = returnToVoice;

  // After a reload: offer the channel this tab was in, or go straight back
  // when that is safe (planVoiceResume in lib/voice-resume.ts).
  const resumeCheckedRef = useRef(false);
  useEffect(() => {
    if (resumeCheckedRef.current) return;
    resumeCheckedRef.current = true;
    void (async () => {
      const saved = readVoiceResume();
      if (!saved) return;
      // A channel clicked while this is being worked out wins.
      const joinsBefore = connectTokenRef.current;
      const navigationType = readNavigationType();
      const [lockHeldElsewhere, microphone] = await Promise.all([
        isVoiceLockHeldElsewhere(),
        navigationType === 'reload' ? readMicrophonePermission() : Promise.resolve('unknown' as const),
      ]);
      if (connectTokenRef.current !== joinsBefore) return;
      const plan = planVoiceResume({
        record: saved,
        serverId,
        now: Date.now(),
        channels: voiceChannelsRef.current ?? null,
        lockHeldElsewhere,
        navigationType,
        microphone,
      });
      if (plan.kind === 'clear') clearVoiceResume();
      if (plan.kind !== 'offer') return;
      setResumeOffer({ channelId: plan.channelId, channelName: plan.channelName });
      if (!plan.auto) return;
      // Offline at the moment of the reload: once more when it comes back.
      if (!(await returnToVoiceRef.current()) && readVoiceResume()) {
        retryArmedRef.current = { online: true, visible: true };
      }
    })();
  }, [serverId]);

  // LiveKit gave up: one more try when the network comes back, and one when
  // the person comes back to the tab — while the record stands.
  useEffect(() => {
    const retry = (which: 'online' | 'visible') => {
      if (!retryArmedRef.current[which]) return;
      // Back in voice, or joining, already.
      if (roomRef.current || activeChannelIdRef.current) return;
      retryArmedRef.current = { ...retryArmedRef.current, [which]: false };
      // Only shortly after the drop: a tab focused half an hour later offers
      // the one-click return instead of joining by itself.
      if (!voiceAutoRetryAllowed(readVoiceResume())) return;
      void returnToVoiceRef.current();
    };
    const onOnline = () => retry('online');
    const onVisible = () => {
      if (document.visibilityState === 'visible') retry('visible');
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  /** "Back to #channel". The click is also the gesture browsers want before they play audio. */
  const resumeVoice = useCallback(async () => {
    if (resumeOffer) await connectToChannel(resumeOffer.channelId);
  }, [resumeOffer, connectToChannel]);

  // A reload reopens the activities view this tab was showing (lf.view.v1);
  // going anywhere else forgets it. A /dm/<id> link opens what it names.
  const viewRestoredRef = useRef(false);
  useEffect(() => {
    if (!viewRestoredRef.current) {
      viewRestoredRef.current = true;
      const saved = initialDm ? null : readLobbyView();
      const channelName = saved ? channelNameFor(saved.channelId) : null;
      if (saved && channelName !== null) {
        setActiveActivityChannel({ channelId: saved.channelId, channelName });
        setMainViewMode('activity');
        return;
      }
    }
    if (mainViewMode === 'activity' && activeActivityChannel) {
      writeLobbyView({ mode: 'activity', channelId: activeActivityChannel.channelId });
    } else {
      clearLobbyView();
    }
  }, [mainViewMode, activeActivityChannel, initialDm, channelNameFor]);

  /**
   * Don't let someone drop out of a call by accident.
   *
   * Everything the lobby opens — the activities hub, a conversation, the
   * admin and settings overlays — renders in the centre column, so the
   * room survives all of it. What does NOT survive is leaving the page:
   * a reload, closing the tab, or one of the hub-only links out of the
   * lobby (`/discover`, `/marketplace`, `/instances/new`). Those are
   * plain anchors ON PURPOSE — a full navigation is what lets the
   * browser ask first. Routing them through `next/link` would make the
   * lobby unmount silently and take the call with it.
   */
  useEffect(() => {
    if (connectionState !== ConnectionState.Connected || !activeChannelId) return;
    const confirmLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Legacy browsers need a returnValue; the string itself is ignored.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', confirmLeave);
    return () => window.removeEventListener('beforeunload', confirmLeave);
  }, [connectionState, activeChannelId]);

  // Restore the last chosen status before the first heartbeat goes out.
  useEffect(() => {
    const stored = readStoredPresenceStatus();
    presenceStatusRef.current = stored;
    setPresenceStatusState(stored);
  }, []);

  const setPresenceStatus = useCallback(
    (status: PresenceStatus) => {
      presenceStatusRef.current = status;
      setPresenceStatusState(status);
      storePresenceStatus(status);
      // Push it immediately instead of waiting out the heartbeat interval,
      // so other members see the change right away. The channel is whichever
      // one currently anchors this user's presence row.
      const channelId = activeChannelId ?? activeTextChannelId;
      if (!channelId) return;
      void fetch('/api/presence', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId, channelId, status }),
      }).catch(() => {
        // The next heartbeat carries the new status anyway.
      });
    },
    [activeChannelId, activeTextChannelId, serverId]
  );

  const value = useMemo<LobbyVoiceContextValue>(
    () => ({
      serverId,
      livekitUrl,
      activeChannelId,
      connectionState,
      connecting,
      error,
      micEnabled,
      cameraEnabled,
      screenShareEnabled,
      screenSharePolicy,
      screenSharePreference,
      deafenEnabled,
      participants,
      mainViewMode,
      activeDm,
      activeActivityChannel,
      activeTextChannelId,
      activeTextChannelName,
      connectToChannel,
      disconnect,
      toggleMic,
      toggleCamera,
      toggleScreenShare,
      setScreenSharePreference,
      toggleDeafen,
      setMainViewMode,
      setActiveTextChannel,
      openDm,
      openActivities,
      getParticipantCameraTrack,
      getParticipantScreenShareTrack,
      isScreenShareJoined,
      joinScreenShare,
      leaveScreenShare,
      setRemoteVolume,
      getRemoteVolume,
      presenceStatus,
      setPresenceStatus,
      serverMuted,
      publishBlocked,
      publishBlockedReason: publishState.reason,
      audioBlocked,
      startAudio,
      voiceResume: activeChannelId ? null : resumeOffer,
      resumeVoice,
      dismissVoiceResume: dropVoiceResume,
    }),
    [
      serverId,
      livekitUrl,
      activeChannelId,
      connectionState,
      connecting,
      error,
      micEnabled,
      cameraEnabled,
      screenShareEnabled,
      screenSharePolicy,
      screenSharePreference,
      deafenEnabled,
      participants,
      mainViewMode,
      activeDm,
      activeActivityChannel,
      activeTextChannelId,
      activeTextChannelName,
      connectToChannel,
      disconnect,
      toggleMic,
      toggleCamera,
      toggleScreenShare,
      setScreenSharePreference,
      toggleDeafen,
      setMainViewMode,
      setActiveTextChannel,
      openDm,
      openActivities,
      getParticipantCameraTrack,
      getParticipantScreenShareTrack,
      isScreenShareJoined,
      joinScreenShare,
      leaveScreenShare,
      setRemoteVolume,
      getRemoteVolume,
      presenceStatus,
      setPresenceStatus,
      serverMuted,
      publishBlocked,
      publishState.reason,
      audioBlocked,
      startAudio,
      resumeOffer,
      resumeVoice,
      dropVoiceResume,
    ]
  );

  return (
    <LobbyVoiceContext.Provider value={value}>
      {children}
        <div ref={remoteAudioContainerRef} aria-hidden style={{ position: 'absolute', width: 0, height: 0, opacity: 0, pointerEvents: 'none', overflow: 'hidden' }} />
      <GuestVerificationDialog
        open={guestCheck === 'open'}
        body={{ displayNameSeed: localDisplayName || undefined }}
        onVerified={(verified) => {
          guestRef.current = verified;
          setGuest(verified);
          setGuestCheck('closed');
          setError(null);
        }}
        onDismiss={() => {
          setGuestCheck('dismissed');
          setError({ key: 'captcha.guest.dismissed' });
        }}
      />
    </LobbyVoiceContext.Provider>
  );
}

export function useLobbyVoice(): LobbyVoiceContextValue {
  const ctx = useContext(LobbyVoiceContext);
  if (!ctx) {
    throw new Error('useLobbyVoice must be used inside <LobbyVoiceProvider>');
  }
  return ctx;
}

/** The voice context, or null outside a <LobbyVoiceProvider> (a lobby without voice). */
export function useOptionalLobbyVoice(): LobbyVoiceContextValue | null {
  return useContext(LobbyVoiceContext);
}

export { ConnectionState };
export type { Participant };
