import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { PermissionsAndroid, Platform } from 'react-native';
import NativeAppSettings from '../src/specs/NativeAppSettings';
import { ColourPanel } from '../src/settings/ColourPanel';
import { SettingsPanel } from '../src/settings/SettingsPanel';
import { setInputMode } from '../src/settings/preferences';
import { openPanel } from '../src/shell/panels';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../src/shell/panels', () => ({ openPanel: jest.fn(), closePanels: jest.fn() }));

afterEach(() => jest.clearAllMocks());

const control = (tree: Renderer.ReactTestRenderer, label: string) =>
  tree.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];

test('settings lists permissions, requests one, and persists the input mode', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(34);
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
  const request = jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('granted');
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<SettingsPanel onBack={() => {}} />); });
  expect(tree.root.findAll(n => n.props.children === 'Nothing connected').length).toBeGreaterThan(0);
  await act(async () => { await control(tree, 'Allow nearby devices').props.onPress(); });
  expect(request).toHaveBeenCalledWith('android.permission.NEARBY_WIFI_DEVICES', expect.any(Object));
  await act(async () => { control(tree, 'Buttons').props.onPress(); });
  expect(NativeAppSettings.setPreference).toHaveBeenCalledWith('inputMode', 'buttons');
  await act(async () => { control(tree, 'Clear saved apps and icons').props.onPress(); });
  expect(control(tree, 'Clear saved apps and icons')).toBeUndefined();
  await act(async () => { control(tree, 'Appearance, Blue').props.onPress(); });
  expect(openPanel).toHaveBeenCalledWith('colour');
  await act(async () => { setInputMode('swipe'); tree.unmount(); });
  jest.restoreAllMocks();
});

test('picking a colour turns wallpaper matching off', async () => {
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<ColourPanel onBack={() => {}} />); });
  expect(control(tree, 'Match wallpaper, Uses your phone\'s colours')).toBeUndefined();
  const other = tree.root.findAll(n => n.props.accessibilityRole === 'radio' && n.props.selected === false && typeof n.props.onPress === 'function' && n.props.accessibilityLabel === undefined);
  await act(async () => { other[0].props.onPress(); });
  expect(NativeAppSettings.setPreference).toHaveBeenCalledWith('matchWallpaper', 'off');
  expect(NativeAppSettings.setPreference).toHaveBeenCalledWith('colorScheme', expect.any(String));
  await act(async () => { tree.unmount(); });
});

test('the app icon can be changed', async () => {
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<ColourPanel onBack={() => {}} />); });
  expect(control(tree, 'Blue icon').props.checked).toBe(true);
  await act(async () => { control(tree, 'Rose icon').props.onPress(); });
  expect(NativeAppSettings.setPreference).toHaveBeenCalledWith('appIcon', 'rose');
  expect(control(tree, 'Rose icon').props.checked).toBe(true);
  expect(control(tree, 'Blue icon').props.checked).toBe(false);
  await act(async () => { tree.unmount(); });
});
