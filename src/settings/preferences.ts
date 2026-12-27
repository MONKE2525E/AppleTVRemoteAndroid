import { useSyncExternalStore } from 'react';
import { track } from '../analytics/analytics';
import art from '../mascot/art';
import NativeAppSettings from '../specs/NativeAppSettings';
import { SCHEMES } from '../theme/schemes';

/** A small persisted choice. Reads are synchronous and return the default until the stored value loads. */
function createPreference<T extends string>(key: string, options: readonly T[], initial: T) {
  let value = initial;
  let loaded: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const apply = (next: T) => {
    if (next === value) return;
    value = next;
    listeners.forEach(listener => listener());
  };
  let chosen = false;
  const load = () => {
    loaded ??= NativeAppSettings.getPreference(key).then(
      // A choice made while the stored one was loading wins.
      stored => { if (!chosen && options.includes(stored as T)) apply(stored as T); },
      () => {},
    );
    return loaded;
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    void load();
    return () => { listeners.delete(listener); };
  };
  const get = () => value;
  return {
    get,
    load,
    set: (next: T) => {
      chosen = true;
      NativeAppSettings.setPreference(key, next);
      apply(next);
    },
    use: () => useSyncExternalStore(subscribe, get),
  };
}

export type InputMode = 'swipe' | 'buttons';
const inputMode = createPreference<InputMode>('inputMode', ['swipe', 'buttons'], 'swipe');
export const useInputMode = inputMode.use;
export function setInputMode(mode: InputMode) {
  inputMode.set(mode);
  track('input_mode_changed', { mode });
}

const haptics = createPreference<'on' | 'off'>('haptics', ['on', 'off'], 'on');
/** Read on every press, so the stored choice is loaded lazily on first use. */
export function isHapticsEnabled(): boolean {
  void haptics.load();
  return haptics.get() === 'on';
}
export function setHapticsEnabled(enabled: boolean) {
  haptics.set(enabled ? 'on' : 'off');
  track('haptics_changed', { enabled });
}
export const useHapticsEnabled = () => haptics.use() === 'on';

export type ThemeMode = 'dark' | 'light';
const themeMode = createPreference<ThemeMode>('themeMode', ['dark', 'light'], 'dark');
export const useThemeMode = themeMode.use;
export const setThemeMode = themeMode.set;

export type SchemeName = keyof typeof SCHEMES;
export const SCHEME_NAMES = Object.keys(SCHEMES) as SchemeName[];
const colorScheme = createPreference<SchemeName>('colorScheme', SCHEME_NAMES, 'blue');
export const useSchemeName = colorScheme.use;
export const setSchemeName = colorScheme.set;

const wallpaper = createPreference<'on' | 'off'>('matchWallpaper', ['on', 'off'], 'off');
export const useMatchWallpaper = () => wallpaper.use() === 'on';
export const setMatchWallpaper = (on: boolean) => wallpaper.set(on ? 'on' : 'off');

export type AppIconName = keyof typeof art.colors;
export const APP_ICON_NAMES = Object.keys(art.colors) as AppIconName[];
/** AppIcon.kt reads this when the app leaves the screen. */
const appIcon = createPreference<AppIconName>('appIcon', APP_ICON_NAMES, 'blue');
export const useAppIcon = appIcon.use;
export const setAppIcon = appIcon.set;

/** Which side of a wide screen the remote's buttons sit on. */
export type RemoteSide = 'left' | 'right';
const remoteSide = createPreference<RemoteSide>('remoteSide', ['left', 'right'], 'right');
export const useRemoteSide = remoteSide.use;
export const setRemoteSide = remoteSide.set;

/** Colours are read before the first frame so the app never flashes the default ones. */
export const loadThemePreferences = () =>
  Promise.all([themeMode.load(), colorScheme.load(), wallpaper.load(), remoteSide.load()]).then(() => {});
