import { ADMIN_SECTION_PATH, type AdminSection } from '@/lib/admin-sections';

/**
 * The settings navigation as data: which pages there are, in groups.
 * Labels are message keys, resolved where the nav renders.
 */
export interface SettingsNavItem {
  href: string;
  labelKey: string;
  icon: string;
  /** Words people search for that are not in the label (a message key). */
  keywordsKey?: string;
}

export interface SettingsNavGroup {
  id: string;
  labelKey: string;
  items: SettingsNavItem[];
}

const COMMUNITY_ICONS: Record<AdminSection, string> = {
  overview: 'dashboard',
  members: 'group',
  channels: 'forum',
  roles: 'shield',
  invites: 'person_add',
  voiceMedia: 'mic',
  apps: 'stadia_controller',
  bots: 'smart_toy',
  plugins: 'dictionary',
  bandwidth: 'data_usage',
  authentication: 'shield_lock',
  email: 'mail',
  storage: 'cloud_upload',
  backups: 'backup',
  audit: 'history',
  moderation: 'storefront',
  health: 'health_and_safety',
  updates: 'system_update',
};

/** Every admin section is in exactly one group (a test checks it). */
export const COMMUNITY_NAV_GROUPS: ReadonlyArray<{ id: string; sections: readonly AdminSection[] }> = [
  { id: 'community', sections: ['overview', 'members', 'channels', 'roles', 'invites', 'voiceMedia'] },
  { id: 'apps', sections: ['apps', 'plugins', 'bots', 'moderation'] },
  { id: 'safety', sections: ['authentication', 'audit'] },
  { id: 'server', sections: ['email', 'storage', 'bandwidth', 'backups', 'health', 'updates'] },
];

/** The community nav for a viewer who may open `sections`; empty groups are left out. */
export function communityNavGroups(sections: readonly AdminSection[]): SettingsNavGroup[] {
  return COMMUNITY_NAV_GROUPS.map((group) => ({
    id: group.id,
    labelKey: `settings.nav.group.${group.id}`,
    items: group.sections
      .filter((section) => sections.includes(section))
      .map((section) => ({
        href: ADMIN_SECTION_PATH[section],
        labelKey: `settings.nav.community.${section}`,
        keywordsKey: `settings.nav.keywords.${section}`,
        icon: COMMUNITY_ICONS[section],
      })),
  })).filter((group) => group.items.length > 0);
}

export const USER_NAV_GROUPS: SettingsNavGroup[] = [
  {
    id: 'account',
    labelKey: 'settings.nav.group.account',
    items: [
      { href: '/settings/my-account', labelKey: 'settings.nav.user.account', icon: 'manage_accounts' },
      { href: '/settings/profile', labelKey: 'settings.nav.user.profile', icon: 'person' },
    ],
  },
  {
    id: 'app',
    labelKey: 'settings.nav.group.app',
    items: [
      { href: '/settings/appearance', labelKey: 'settings.nav.user.appearance', icon: 'palette' },
      { href: '/settings/accessibility', labelKey: 'settings.nav.user.accessibility', icon: 'accessibility_new' },
      { href: '/settings/voice-video', labelKey: 'settings.nav.user.voiceVideo', icon: 'videocam' },
      { href: '/settings/keybinds', labelKey: 'settings.nav.user.keybinds', icon: 'keyboard' },
      { href: '/settings/notifications', labelKey: 'settings.nav.user.notifications', icon: 'notifications' },
    ],
  },
  {
    id: 'privacy',
    labelKey: 'settings.nav.group.privacy',
    items: [
      { href: '/settings', labelKey: 'settings.nav.user.privacy', icon: 'visibility_lock' },
      { href: '/settings/active-sessions', labelKey: 'settings.nav.user.sessions', icon: 'devices' },
    ],
  },
];

/** Is `item` the page at `pathname`? The two index pages match exactly: the others sit below them. */
export function isNavItemActive(item: SettingsNavItem, pathname: string): boolean {
  return (
    pathname === item.href ||
    (item.href !== '/settings' && item.href !== '/admin/settings' && pathname.startsWith(`${item.href}/`))
  );
}

/** Lower-cased in the page language and without accents, so "goruntu" finds "Görüntü". */
function fold(text: string, locale: string): string {
  return text
    .toLocaleLowerCase(locale)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i');
}

/** The groups narrowed to what matches every word of `query`. */
export function filterNavGroups(
  groups: readonly SettingsNavGroup[],
  query: string,
  translate: (key: string) => string,
  locale: string
): SettingsNavGroup[] {
  const words = fold(query, locale).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...groups];
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        const haystack = fold(
          [translate(item.labelKey), item.keywordsKey ? translate(item.keywordsKey) : ''].join(' '),
          locale
        );
        return words.every((word) => haystack.includes(word));
      }),
    }))
    .filter((group) => group.items.length > 0);
}
