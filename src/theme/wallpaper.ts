import type { ColorRoles } from './theme';

/** Android's Material You palettes: `accent1`, `accent2` and `neutral1`, each keyed by Android shade (0 is white, 1000 black). */
export interface WallpaperPalettes {
  accent1: Record<string, string>;
  accent2: Record<string, string>;
  neutral1: Record<string, string>;
}

const channel = (hex: string, index: number) => parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);

/** Shades Android does not publish sit between two that it does. */
function shade(palette: Record<string, string>, value: number): string {
  const stops = Object.keys(palette).map(Number).sort((a, b) => a - b);
  const low = stops.filter(stop => stop <= value).pop() ?? stops[0];
  const high = stops.find(stop => stop >= value) ?? low;
  if (low === high) return palette[low];
  const mix = (value - low) / (high - low);
  return `#${[0, 1, 2]
    .map(i => Math.round(channel(palette[low], i) * (1 - mix) + channel(palette[high], i) * mix).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** The same roles Material picks for a fixed colour. A role's tone is 100 minus a tenth of Android's shade. */
export function rolesFromWallpaper({ accent1, accent2, neutral1 }: WallpaperPalettes, dark: boolean, base: ColorRoles): ColorRoles {
  const primary = (tone: number) => shade(accent1, 1000 - tone * 10);
  const secondary = (tone: number) => shade(accent2, 1000 - tone * 10);
  const neutral = (tone: number) => shade(neutral1, 1000 - tone * 10);
  const surfaces = dark
    ? { surface: 6, surfaceContainerLowest: 4, surfaceContainerLow: 10, surfaceContainer: 12, surfaceContainerHigh: 17, surfaceContainerHighest: 22, onSurface: 90, onSurfaceVariant: 80, outline: 60, outlineVariant: 30 }
    : { surface: 98, surfaceContainerLowest: 100, surfaceContainerLow: 96, surfaceContainer: 94, surfaceContainerHigh: 92, surfaceContainerHighest: 90, onSurface: 10, onSurfaceVariant: 30, outline: 50, outlineVariant: 80 };
  return {
    ...base,
    ...(Object.fromEntries(Object.entries(surfaces).map(([role, tone]) => [role, neutral(tone)])) as Pick<ColorRoles, keyof typeof surfaces>),
    primary: primary(dark ? 80 : 40),
    onPrimary: primary(dark ? 20 : 100),
    primaryContainer: primary(dark ? 30 : 90),
    onPrimaryContainer: primary(dark ? 90 : 30),
    secondary: secondary(dark ? 80 : 40),
    onSecondary: secondary(dark ? 20 : 100),
    secondaryContainer: secondary(dark ? 30 : 90),
    onSecondaryContainer: secondary(dark ? 90 : 30),
  };
}
