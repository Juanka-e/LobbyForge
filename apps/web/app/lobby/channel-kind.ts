/** What a channel is, as the lobby draws it. */
export type ChannelKind = 'text' | 'announcement' | 'activity' | 'voice' | 'stage';

const ICONS: Record<ChannelKind, string> = {
  text: 'tag',
  announcement: 'campaign',
  activity: 'stadia_controller',
  voice: 'volume_up',
  stage: 'podium',
};

/** The Material Symbol for a channel; an unknown kind reads as plain text. */
export function channelIcon(kind: string | null | undefined): string {
  return ICONS[kind as ChannelKind] ?? ICONS.text;
}
