'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { useT } from '@/lib/i18n/client';
import { Avatar } from '@/components/Avatar';
import { useEmailRestriction, useVerifyEmailAction } from '@/components/email-verification/EmailUnverifiedNotice';
import { useLiveMembers } from './LiveMembersProvider';
import { useLobbyVoice } from './LobbyVoiceProvider';
import { useRoomOccupants, type RoomOccupants } from './server-presence';

/**
 * The live strip: the rooms with a light on. Every voice room that has
 * people in it or a game running, at the top of the sidebar — who is
 * there, what they are playing, one tap to join. Nobody anywhere, no strip.
 *
 * The room the viewer is already in is not repeated here; the voice panel
 * at the bottom of the sidebar is about that one.
 */

const ACTIVITIES_POLL_MS = 20_000;
const MAX_FACES = 4;

interface Room {
  id: string;
  name: string;
}

/** channelId → the app running there. Read again whenever `trigger` changes. */
function useRunningApps(serverId: string, trigger: string): ReadonlyMap<string, string> {
  const [running, setRunning] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => {
    let cancelled = false;
    const read = async () => {
      try {
        const res = await fetch(`/api/servers/${encodeURIComponent(serverId)}/activities`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok) return;
        const body = (await res.json()) as { activities?: Array<{ channelId: string; pluginId: string }> };
        if (cancelled || !Array.isArray(body.activities)) return;
        setRunning(new Map(body.activities.map((activity) => [activity.channelId, activity.pluginId])));
      } catch {
        // The next poll reads again.
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), ACTIVITIES_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [serverId, trigger]);
  return running;
}

export function LobbyLiveStrip({
  serverId,
  rooms,
  initialOccupants,
  apps,
  knownNames,
}: {
  serverId: string;
  rooms: readonly Room[];
  initialOccupants: RoomOccupants;
  apps: ReadonlyArray<{ id: string; name: string }>;
  knownNames: Readonly<Record<string, string>>;
}) {
  const t = useT();
  const voice = useLobbyVoice();
  const headingId = useId();
  const emailLock = useEmailRestriction();
  const verifyEmail = useVerifyEmailAction();
  const liveMembers = useLiveMembers()?.members;
  const people = useMemo(
    () => new Map((liveMembers ?? []).map((member) => [member.id, member])),
    [liveMembers]
  );
  const roomIds = useMemo(() => rooms.map((room) => room.id), [rooms]);
  const occupants = useRoomOccupants(serverId, roomIds, initialOccupants);
  const occupied = Object.keys(occupants).sort().join(',');
  const running = useRunningApps(serverId, occupied);

  const live = rooms.filter(
    (room) => room.id !== voice.activeChannelId && ((occupants[room.id]?.length ?? 0) > 0 || running.has(room.id))
  );
  if (live.length === 0) return verifyEmail.dialog;

  return (
    <section aria-labelledby={headingId} data-testid="live-strip" className="mb-3">
      <h3 id={headingId} className="mb-1 flex h-6 items-center gap-1.5 px-2 text-[12px] font-semibold text-ember">
        <span className="size-1.5 rounded-full bg-ember" aria-hidden />
        {t('lobby.live.title')}
      </h3>
      <ul className="space-y-1">
        {live.map((room) => {
          const ids = occupants[room.id] ?? [];
          const names = ids.map((id) => people.get(id)?.name ?? knownNames[id] ?? t('lobby.voice.unknownMember'));
          const appId = running.get(room.id);
          const appName = appId ? (apps.find((app) => app.id === appId)?.name ?? appId) : null;
          const joining = voice.connecting && voice.activeChannelId === room.id;
          return (
            <li key={room.id} className="rounded-lg bg-surface-container p-2" data-live-room={room.id}>
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-[14px] font-semibold leading-5 text-text-primary">{room.name}</p>
                {appName ? (
                  <button
                    type="button"
                    data-mobile-nav-close
                    onClick={() => voice.openActivities({ channelId: room.id, channelName: room.name })}
                    aria-label={t('lobby.live.openActivity')}
                    title={t('lobby.live.openActivity')}
                    className="grid size-7 flex-none place-items-center rounded-md text-text-secondary transition-colors hover:bg-surface-container-high hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden>stadia_controller</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  data-mobile-nav-close
                  disabled={joining}
                  onClick={() => (emailLock.restricted ? verifyEmail.request() : void voice.connectToChannel(room.id))}
                  aria-label={t('lobby.live.joinRoom', { room: room.name })}
                  className="h-7 flex-none rounded-md bg-primary-container px-2.5 text-[12px] font-semibold text-on-primary-container transition-[filter] hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-60"
                >
                  {t('lobby.live.join')}
                </button>
              </div>
              {ids.length > 0 ? (
                <div className="mt-1.5 flex min-w-0 items-center gap-2" title={names.join(', ')}>
                  <span className="flex flex-none items-center -space-x-1.5">
                    {ids.slice(0, MAX_FACES).map((id, index) => (
                      <Avatar
                        key={id}
                        userId={id}
                        name={names[index] ?? ''}
                        avatarUrl={people.get(id)?.avatarUrl}
                        locale={t.locale}
                        size={22}
                        className="ring-2 ring-surface-container"
                      />
                    ))}
                  </span>
                  <span className="min-w-0 truncate text-[12px] leading-4 text-text-secondary">{names.join(', ')}</span>
                </div>
              ) : null}
              {appName ? (
                <p className="mt-1 truncate text-[12px] font-medium leading-4 text-ember">{t('lobby.live.playing', { app: appName })}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {verifyEmail.dialog}
    </section>
  );
}
