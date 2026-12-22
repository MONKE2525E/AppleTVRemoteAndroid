import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Appearance, AppState, StatusBar } from 'react-native';
import NativeAppSettings from '../specs/NativeAppSettings';
import { useMatchWallpaper, useSchemeName, useThemeMode } from '../settings/preferences';
import { SCHEMES } from './schemes';
import { rolesFromWallpaper, type WallpaperPalettes } from './wallpaper';

export type ColorRoles = { readonly [Role in keyof (typeof SCHEMES)['blue']['dark']]: string };

/** Material colour roles, plus where this app uses them: content sits in darker wells on a lighter page. */
export interface Colors extends ColorRoles {
  page: string;
  /** Touchpad, lists and text fields. */
  well: string;
  /** Neutral buttons. */
  key: string;
  onKey: string;
}

const withSurfaces = (roles: ColorRoles): Colors => ({
  ...roles,
  page: roles.surfaceContainer,
  well: roles.surface,
  key: roles.surfaceContainerHighest,
  onKey: roles.onSurface,
});

export const DEFAULT_COLORS = withSurfaces(SCHEMES.blue.dark);
const ThemeContext = createContext<Colors>(DEFAULT_COLORS);

export const useColors = () => useContext(ThemeContext);

const cache = new WeakMap<object, WeakMap<object, unknown>>();
/** Builds a StyleSheet once per colour scheme. `create` must be a module-level function. */
export function useStyles<T>(create: (c: Colors) => T): T {
  const colors = useColors();
  let byColors = cache.get(create);
  if (!byColors) cache.set(create, (byColors = new WeakMap()));
  let styles = byColors.get(colors) as T | undefined;
  if (!styles) byColors.set(colors, (styles = create(colors)));
  return styles;
}

/** Null below Android 12, which has no wallpaper colours. */
export function useWallpaperPalettes(): WallpaperPalettes | null {
  const [palettes, setPalettes] = useState<WallpaperPalettes | null>(null);
  useEffect(() => {
    let cancelled = false;
    const read = () => void NativeAppSettings.getWallpaperPalettes().then(
      next => { if (!cancelled) setPalettes(next as WallpaperPalettes | null); },
      () => {},
    );
    read();
    // The wallpaper can change while the app is in the background.
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') read(); });
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);
  return palettes;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = useThemeMode();
  const name = useSchemeName();
  const matchWallpaper = useMatchWallpaper();
  const palettes = useWallpaperPalettes();
  const colors = useMemo(() => {
    const roles: ColorRoles = SCHEMES[name][mode];
    return withSurfaces(matchWallpaper && palettes ? rolesFromWallpaper(palettes, mode === 'dark', roles) : roles);
  }, [name, mode, matchWallpaper, palettes]);
  // A deep shade in both modes, because the system draws white controls on it.
  const mediaColor = matchWallpaper && palettes ? rolesFromWallpaper(palettes, true, SCHEMES[name].dark).primaryContainer : SCHEMES[name].dark.primaryContainer;
  // Read by AppleTVService.kt, for the media notification of something without artwork.
  useEffect(() => NativeAppSettings.setPreference('mediaColor', mediaColor), [mediaColor]);
  // System bars, the keyboard and system dialogs follow the app's choice, not the phone's.
  useEffect(() => Appearance.setColorScheme(mode), [mode]);
  return (
    <ThemeContext.Provider value={colors}>
      <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />
      {children}
    </ThemeContext.Provider>
  );
}
