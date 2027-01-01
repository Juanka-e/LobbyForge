/**
 * "My settings were saved" — told to the rest of the open page. Settings
 * open over the lobby, which keeps running underneath: without this, a new
 * keybind or notification level only took effect after a reload.
 *
 * `detail.settings` is what PATCH /api/settings/me answered with.
 */
export const USER_SETTINGS_CHANGED_EVENT = 'lf-user-settings-changed';

export interface SavedUserSettings {
  theme?: string;
  notifications?: unknown;
  audio?: unknown;
  privacy?: unknown;
  keybinds?: unknown;
  updatedAt?: string;
}

export function announceUserSettings(settings: SavedUserSettings): void {
  window.dispatchEvent(new CustomEvent(USER_SETTINGS_CHANGED_EVENT, { detail: { settings } }));
}

/** Calls `listener` after every save on this page; returns the unsubscribe. */
export function onUserSettingsChanged(listener: (settings: SavedUserSettings) => void): () => void {
  const handle = (event: Event) => {
    const settings = (event as CustomEvent<{ settings?: SavedUserSettings }>).detail?.settings;
    if (settings) listener(settings);
  };
  window.addEventListener(USER_SETTINGS_CHANGED_EVENT, handle);
  return () => window.removeEventListener(USER_SETTINGS_CHANGED_EVENT, handle);
}
