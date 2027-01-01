import type { Metadata } from 'next';
import { getEffectiveServerVoiceSettings, type ServerVoiceSettingsRow } from '@lobbyforge/db';
import { adminPageMetadata, requireAdminSection } from '@/lib/admin-access';
import { getDb } from '@/lib/db';
import SettingsShell from '@/app/SettingsShell';
import NoCommunity from '@/app/admin/NoCommunity';
import VoiceMediaClient, { type VoiceSettingsView } from './VoiceMediaClient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
  return adminPageMetadata('voiceMedia', 'adminSettings.voiceMedia.metaTitle');
}

export default async function VoiceMediaSettingsPage() {
  const access = await requireAdminSection('voiceMedia');
  if (!access.server) return <NoCommunity titleKey="adminSettings.voiceMedia.title" sections={access.sections} />;
  const settings = await getEffectiveServerVoiceSettings(getDb(), access.server.id).catch(() => null);

  return (
    <SettingsShell scope="community" sections={access.sections}>
      <VoiceMediaClient serverId={access.server.id} initial={settings ? toView(settings) : null} />
    </SettingsShell>
  );
}

function toView(settings: ServerVoiceSettingsRow): VoiceSettingsView {
  return {
    serverId: settings.serverId,
    defaultUserLimit: settings.defaultUserLimit,
    requirePushToTalk: settings.requirePushToTalk,
    startMuted: settings.startMuted,
    allowCamera: settings.allowCamera,
    allowScreenShare: settings.allowScreenShare,
    maxCameraUsersPerRoom: settings.maxCameraUsersPerRoom,
    maxScreenShareUsersPerRoom: settings.maxScreenShareUsersPerRoom,
    maxScreenShareHeight: settings.maxScreenShareHeight,
    maxScreenShareFps: settings.maxScreenShareFps,
    updatedAt: settings.updatedAt.toISOString(),
  };
}
