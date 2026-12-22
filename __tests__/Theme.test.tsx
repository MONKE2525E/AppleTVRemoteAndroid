import Renderer, { act } from 'react-test-renderer';
import NativeAppSettings from '../src/specs/NativeAppSettings';
import { loadThemePreferences, setInputMode, useInputMode, useThemeMode } from '../src/settings/preferences';
import { ThemeProvider } from '../src/theme/theme';
import { SCHEMES } from '../src/theme/schemes';
import { rolesFromWallpaper, type WallpaperPalettes } from '../src/theme/wallpaper';

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(at => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

type Role = Exclude<keyof typeof SCHEMES.blue.dark, never>;
const SURFACES: Role[] = ['surface', 'surfaceContainer', 'surfaceContainerHigh', 'surfaceContainerHighest'];
const PAIRS: [Role, Role][] = [
  ...SURFACES.flatMap(surface => [['onSurface', surface], ['onSurfaceVariant', surface]] as [Role, Role][]),
  ['primary', 'surface'],
  ['primary', 'surfaceContainer'],
  ['primary', 'surfaceContainerHigh'],
  ['error', 'surface'],
  ['error', 'surfaceContainerHigh'],
  ['onPrimary', 'primary'],
  ['onPrimaryContainer', 'primaryContainer'],
  ['onSecondary', 'secondary'],
  ['onSecondaryContainer', 'secondaryContainer'],
  ['onTertiary', 'tertiary'],
  ['onTertiaryContainer', 'tertiaryContainer'],
  ['onErrorContainer', 'errorContainer'],
];

test.each(Object.entries(SCHEMES))('%s text roles are readable in both modes', (_name, scheme) => {
  for (const mode of ['dark', 'light'] as const) {
    for (const [text, background] of PAIRS) {
      const ratio = contrast(scheme[mode][text], scheme[mode][background]);
      expect({ mode, text, background, readable: ratio >= 4.5 }).toEqual({ mode, text, background, readable: true });
    }
  }
});

test('wallpaper roles take Material tones and interpolate missing shades', () => {
  const palettes: WallpaperPalettes = {
    accent1: { 0: '#ffffff', 200: '#aabbcc', 600: '#112233', 1000: '#000000' },
    accent2: { 0: '#ffffff', 1000: '#000000' },
    neutral1: { 0: '#ffffff', 900: '#202020', 1000: '#000000' },
  };
  const dark = rolesFromWallpaper(palettes, true, SCHEMES.blue.dark);
  const light = rolesFromWallpaper(palettes, false, SCHEMES.blue.light);
  expect(dark.primary).toBe('#aabbcc');
  expect(light.primary).toBe('#112233');
  // Tone 6 is shade 940, 40% of the way from 900 to 1000.
  expect(dark.surface).toBe('#131313');
  expect(dark.error).toBe(SCHEMES.blue.dark.error);
});

const render = async <T,>(use: () => T) => {
  const seen: { value?: T } = {};
  const Probe = () => {
    seen.value = use();
    return null;
  };
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<Probe />); });
  return { seen, unmount: () => act(async () => { tree.unmount(); }) };
};

test('a stored choice loads', async () => {
  jest.mocked(NativeAppSettings.getPreference).mockImplementation(async key => (key === 'themeMode' ? 'light' : null));
  await loadThemePreferences();
  const { seen, unmount } = await render(useThemeMode);
  expect(seen.value).toBe('light');
  await unmount();
});

test('a choice made while the stored one loads wins', async () => {
  let resolve!: (value: string) => void;
  jest.mocked(NativeAppSettings.getPreference).mockImplementation(() => new Promise(done => { resolve = done; }));
  const { seen, unmount } = await render(useInputMode);
  await act(async () => { setInputMode('buttons'); });
  await act(async () => { resolve('swipe'); });
  expect(seen.value).toBe('buttons');
  await unmount();
});

test('the media notification gets a deep theme colour, also in light mode', async () => {
  jest.mocked(NativeAppSettings.getPreference).mockImplementation(async () => null);
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<ThemeProvider>{null}</ThemeProvider>); });
  expect(NativeAppSettings.setPreference).toHaveBeenCalledWith('mediaColor', SCHEMES.blue.dark.primaryContainer);
  await act(async () => { tree.unmount(); });
});
