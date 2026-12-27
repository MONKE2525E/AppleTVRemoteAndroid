import type * as ReactModule from 'react';
import type * as RendererModule from 'react-test-renderer';
import { BackHandler, PermissionsAndroid, Platform } from 'react-native';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: unknown }) => children,
}));
jest.mock('posthog-react-native', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../src/shell/Shell', () => ({ Shell: () => 'remote-screen' }));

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
  const button = tree.root.findAll(node => node.props?.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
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

test('an update notification opens the cached release during onboarding', async () => {
  const { Linking } = require('react-native');
  const updates = require('../src/specs/NativeAppUpdates').default;
  let onLink: ((event: { url: string }) => void) | undefined;
  jest.spyOn(Linking, 'addEventListener').mockImplementation((...args: unknown[]) => {
    onLink = args[1] as typeof onLink;
    return { remove: () => {} };
  });
  updates.getCachedUpdate.mockResolvedValue({ available: true, installedVersion: '1.5.0', versionName: '1.6.0', versionCode: 10 });
  const tree = await launch();
  await act(async () => { onLink?.({ url: 'tvremote://updates' }); });
  expect(text(tree)).toContain('1.6.0');
  expect(text(tree)).toContain('Install update');
  expect(updates.checkForUpdate).not.toHaveBeenCalled();
});

test('a new install explains before each prompt, and denying does not block', async () => {
  const tree = await launch();
  expect(text(tree)).not.toContain('remote-screen');
  expect(request).not.toHaveBeenCalled();
  await press(tree, 'Skip the tour');
  expect(text(tree)).toContain('Let me find your TV');
  expect(request).not.toHaveBeenCalled();
  await press(tree, 'Allow');
  expect(request).toHaveBeenCalledTimes(1);
  expect(text(tree)).toContain('Keep me on your lock screen');
  await press(tree, 'Not now');
  expect(prefs.playback_notification_requested).toBe('true');
  expect(text(tree)).toContain('Share usage and crashes?');
  await act(async () => { back!(); });
  expect(text(tree)).toContain('Keep me on your lock screen');
  expect(prefs.analyticsConsent).toBeUndefined();
  await press(tree, 'Not now');
  await press(tree, "Don't share");
  expect(prefs.analyticsConsent).toBe('denied');
  expect(prefs.onboarding).toBe('done');
  expect(text(tree)).not.toContain('remote-screen');
  await press(tree, 'Find my TV');
  expect(text(tree)).toContain('remote-screen');
  expect(request).toHaveBeenCalledTimes(1);
});

test('a step is left once, however many taps arrive before it is gone', async () => {
  const tree = await launch();
  const twice = async (first: string, second = first) => {
    const [a, b] = [first, second].map(label => tree.root.findAll(node => node.props?.accessibilityLabel === label && typeof node.props.onPress === 'function')[0]);
    await act(async () => { a.props.onPress(); b.props.onPress(); });
  };
  await twice('Show me around', 'Skip the tour');
  expect(text(tree)).toContain('Tap to select');
  await twice('Skip the tour');
  expect(text(tree)).toContain('Let me find your TV');
  await press(tree, 'Not now');
  await press(tree, 'Not now');
  await twice("Don't share", 'Share');
  expect(prefs.analyticsConsent).toBe('denied');
  expect(text(tree)).toContain('Find my TV');
});

test('back on the last step opens the app instead of asking again', async () => {
  const tree = await launch();
  for (const label of ['Skip the tour', 'Not now', 'Not now', 'Share']) await press(tree, label);
  await act(async () => { back!(); });
  expect(text(tree)).toContain('remote-screen');
  expect(prefs.analyticsConsent).toBe('granted');
});

test('the tour waits for each gesture, sends nothing to a TV, then carries on with setup', async () => {
  jest.useFakeTimers();
  try {
    const tree = await launch();
    const { appleTV } = require('../src/appletv/client');
    const sent = [jest.spyOn(appleTV, 'pressButton'), jest.spyOn(appleTV, 'holdButton')];
    const gesture = async (actionName: string) => {
      const pad = tree.root.findAll(node => node.props?.accessibilityLabel === 'Touchpad' && node.props.onAccessibilityAction)[0];
      await act(async () => { pad.props.onAccessibilityAction({ nativeEvent: { actionName } }); });
    };
    const wait = () => act(async () => { jest.advanceTimersByTime(3000); });

    await press(tree, 'Show me around');
    // Each lesson, a gesture that isn't it, the one that is, and what the mascot says then.
    for (const [title, wrong, right, answer] of [
      ['Tap to select', 'left', 'activate', 'that presses OK'],
      ['Swipe to move', 'activate', 'left', 'Each swipe moves one step'],
      ['Swipe farther', 'longpress', 'down', 'Long lists are easy'],
      ['Press and hold', 'activate', 'longpress', 'opens more options'],
    ]) {
      expect(text(tree)).toContain(title);
      await gesture(wrong);
      await wait();
      expect(text(tree)).toContain(title);
      await gesture(right);
      expect(text(tree)).toContain(answer);
      await wait();
    }
    expect(text(tree)).toContain('Let me find your TV');
    for (const spy of sent) expect(spy).not.toHaveBeenCalled();
    await act(async () => { tree.unmount(); });
  } finally {
    jest.useRealTimers();
  }
});

test('skipping nearby devices asks nothing and carries on', async () => {
  const tree = await launch();
  await press(tree, 'Skip the tour');
  await press(tree, 'Not now');
  expect(text(tree)).toContain('Keep me on your lock screen');
  expect(request).not.toHaveBeenCalled();
});

test('both analytics answers are equal and nothing is preselected', async () => {
  const tree = await launch({}, true);
  // The kind decides the colour; neither answer may stand out.
  const answers = ["Don't share", 'Share'].map(label => tree.root.find(node => node.props.label === label));
  expect(answers.map(node => node.props.kind)).toEqual([undefined, undefined]);
  expect(tree.root.findAll(node => node.props.selected === true || node.props.checked === true)).toHaveLength(0);
  const shown = text(tree);
  for (const words of ['PostHog', 'random ID', 'app version', 'Android version', 'network addresses are removed', 'change this in Settings']) {
    expect(shown).toContain(words);
  }
  expect(shown).toContain('Privacy policy');
  expect(shown).toContain('Terms');
  expect(prefs.analyticsConsent).toBeUndefined();
});

test('choosing to share records consent', async () => {
  const tree = await launch({}, true);
  await press(tree, 'Share');
  expect(prefs.analyticsConsent).toBe('granted');
});

test('an updated install is only asked about analytics, and back answers nothing', async () => {
  const tree = await launch({ analyticsOptOut: '0' }, true);
  expect(text(tree)).toContain('Share usage and crashes?');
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
  expect(text(tree)).toContain("I'm your new remote");
});

test('below Android 13 there are no permission steps', async () => {
  const RN = require('react-native') as { Platform: typeof Platform };
  jest.spyOn(RN.Platform, 'Version', 'get').mockReturnValue(32);
  const tree = await launch();
  await press(tree, 'Skip the tour');
  expect(text(tree)).toContain('Share usage and crashes?');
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
