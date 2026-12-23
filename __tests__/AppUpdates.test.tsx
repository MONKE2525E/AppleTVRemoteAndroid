import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Linking } from 'react-native';
import { AppUpdates, openAppUpdates } from '../src/updates/AppUpdates';
import NativeAppUpdates from '../src/specs/NativeAppUpdates';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));

const check = jest.spyOn(NativeAppUpdates, 'checkForUpdate');
const cached = jest.spyOn(NativeAppUpdates, 'getCachedUpdate');
const install = jest.spyOn(NativeAppUpdates, 'installUpdate');
afterEach(() => jest.clearAllMocks());

test('notification opens the saved update without another check and installs it', async () => {
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValueOnce('tvremote://updates');
  cached.mockResolvedValueOnce({ available: true, installedVersion: '1.0', versionName: '1.1.0', versionCode: 2, size: 80000000 });
  install.mockResolvedValue(undefined);
  let tree: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<AppUpdates />); });
  expect(check).not.toHaveBeenCalled();
  const button = tree!.root.findAll(n => n.props.accessibilityLabel === 'Install update' && typeof n.props.onPress === 'function')[0];
  await act(async () => { await button.props.onPress(); });
  expect(install).toHaveBeenCalledWith(2);
  await act(async () => tree!.unmount());
});

test('manual check shows network errors and can retry', async () => {
  let tree: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<AppUpdates />); });
  expect(check).not.toHaveBeenCalled();
  check.mockRejectedValueOnce(new Error('Offline'));
  await act(async () => { openAppUpdates(); });
  expect(tree!.root.findAllByProps({ accessibilityRole: 'alert' })[0].props.children).toBe('Offline');
  check.mockResolvedValueOnce({ available: false, installedVersion: '1.1.0' });
  await act(async () => { openAppUpdates(); });
  expect(tree!.root.findAllByProps({ accessibilityRole: 'alert' })).toHaveLength(0);
  await act(async () => tree!.unmount());
});
