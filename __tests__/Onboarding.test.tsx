import type * as ReactModule from 'react';
import type * as RendererModule from 'react-test-renderer';
import { BackHandler, PermissionsAndroid, Platform } from 'react-native';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: unknown }) => children,
}));
jest.mock('posthog-react-native', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../src/remote/RemoteScreen', () => ({ RemoteScreen: () => 'remote-screen' }));

// React is re-required after every module reset so there is only one copy.
let React: typeof ReactModule;
let Renderer: typeof RendererModule;
let act: typeof RendererModule.act;
let prefs: Record<string, string>;
let request: jest.SpyInstance;
let back: (() => boolean | null | undefined) | undefined;

async function launch(stored: Record<string, string> = {}, updated = false) {
  prefs = { ...stored };
  const settings = require('../src/specs/NativeAppSettings').default;
  settings.getPreference.mockImplementation(async (key: string) => prefs[key] ?? null);
  settings.setPreference.mockImplementation((key: string, value: string) => { prefs[key] = value; });
  settings.getAppInfo.mockResolvedValue({
    version: '1.2.0', build: '3', namespace: 'n', firstInstallTime: 1, lastUpdateTime: updated ? 2 : 1,
  });
  const App = require('../App').default;
  let tree!: RendererModule.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<App />); });
  return tree;
}

const text = (tree: RendererModule.ReactTestRenderer) => JSON.stringify(tree.toJSON());
const press = async (tree: RendererModule.ReactTestRenderer, label: string) => {
  const button = tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
  await act(async () => { button.props.onPress(); });
};

beforeEach(() => {
  jest.resetModules();
  React = require('react');
  Renderer = require('react-test-renderer');
  act = Renderer.act;
  back = undefined;
  const RN = require('react-native') as { Platform: typeof Platform; PermissionsAndroid: typeof PermissionsAndroid; BackHandler: typeof BackHandler };
  jest.replaceProperty(RN.Platform, 'OS', 'android');
  jest.spyOn(RN.Platform, 'Version', 'get').mockReturnValue(34);
  jest.spyOn(RN.PermissionsAndroid, 'check').mockResolvedValue(false);
  request = jest.spyOn(RN.PermissionsAndroid, 'request').mockResolvedValue('denied');
  jest.spyOn(RN.BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    back = handler as () => boolean;
    return { remove: () => { back = undefined; } };
  });
});
afterEach(() => jest.restoreAllMocks());

test('a new install explains before each prompt, and denying does not block', async () => {
  const tree = await launch();
  expect(text(tree)).not.toContain('remote-screen');
  expect(request).not.toHaveBeenCalled();
  await press(tree, 'Continue');
  expect(text(tree)).toContain('Find your devices');
  expect(request).not.toHaveBeenCalled();
  await press(tree, 'Allow nearby devices');
  expect(request).toHaveBeenCalledTimes(1);
  expect(text(tree)).toContain('Optional.');
  await press(tree, 'Not now');
  expect(prefs.playback_notification_requested).toBe('true');
  expect(text(tree)).toContain('Share analytics?');
  await act(async () => { back!(); });
  expect(text(tree)).toContain('Optional.');
  expect(prefs.analyticsConsent).toBeUndefined();
  await press(tree, 'Not now');
  // Off is preselected.
  await press(tree, 'Continue');
  expect(prefs.analyticsConsent).toBe('denied');
  expect(prefs.onboarding).toBe('done');
  expect(text(tree)).toContain('remote-screen');
  expect(request).toHaveBeenCalledTimes(1);
});

test('choosing to share records consent', async () => {
  const tree = await launch({}, true);
  await press(tree, 'Share analytics and crash reports');
  await press(tree, 'Continue');
  expect(prefs.analyticsConsent).toBe('granted');
});

test('an updated install is only asked about analytics, and back answers nothing', async () => {
  const tree = await launch({ analyticsOptOut: '0' }, true);
  expect(text(tree)).toContain('Share analytics?');
  expect(back).toBeUndefined();
  expect(prefs.analyticsConsent).toBeUndefined();
  expect(prefs.onboarding).toBeUndefined();
});

test.each([
  ['opted out in an older version', { analyticsOptOut: '1' }],
  ['already finished', { onboarding: 'done' }],
])('an updated install that %s goes straight to the app', async (_name, stored) => {
  const tree = await launch(stored, true);
  expect(text(tree)).toContain('remote-screen');
  expect(request).not.toHaveBeenCalled();
});

test('setup interrupted by an update resumes in full', async () => {
  const tree = await launch({ onboarding: 'full' }, true);
  expect(text(tree)).toContain('TV Remote');
});

test('below Android 13 there are no permission steps', async () => {
  const RN = require('react-native') as { Platform: typeof Platform };
  jest.spyOn(RN.Platform, 'Version', 'get').mockReturnValue(32);
  const tree = await launch();
  await press(tree, 'Continue');
  expect(text(tree)).toContain('Share analytics?');
});

test('playback explains itself before Android asks, and not again after an answer', async () => {
  prefs = {};
  const settings = require('../src/specs/NativeAppSettings').default;
  settings.getPreference.mockImplementation(async (key: string) => prefs[key] ?? null);
  settings.setPreference.mockImplementation((key: string, value: string) => { prefs[key] = value; });
  const RN = require('react-native');
  RN.AppState.currentState = 'active';
  jest.doMock('../src/appletv/useAppleTV', () => ({ useAppleTV: () => ({ playback: { playbackState: 'playing' } }) }));
  const { PlaybackActivityPermission } = require('../src/appletv/PlaybackActivityPermission');
  let tree!: RendererModule.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<PlaybackActivityPermission />); });
  expect(text(tree)).toContain('Playback controls');
  expect(request).not.toHaveBeenCalled();
  await press(tree, 'Allow notifications');
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => { tree.unmount(); });
  await act(async () => { tree = Renderer.create(<PlaybackActivityPermission />); });
  expect(tree.toJSON()).toBeNull();
  jest.dontMock('../src/appletv/useAppleTV');
});
