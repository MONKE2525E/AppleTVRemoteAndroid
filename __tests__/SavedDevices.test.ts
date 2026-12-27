import { DeviceEventEmitter } from 'react-native';
import type { AppleTVDeviceInfo } from '../src/appletv/types';

const device = (id: string, name: string): AppleTVDeviceInfo => ({ id, name, address: '192.0.2.10', port: 7000, model: null, identifier: id, paired: true });
const tv = device('tv', 'Living Room');
const speaker = device('cast:1', 'Kitchen');

/** The app as it starts, with these devices saved on the phone. */
function launch(saved: AppleTVDeviceInfo[]) {
  jest.resetModules();
  const native = require('../src/specs/NativeAppleTV').default;
  native.getSavedDevices.mockReturnValue(saved);
  const { appleTV } = require('../src/appletv/client') as typeof import('../src/appletv/client');
  const { appleTVStore } = require('../src/appletv/store') as typeof import('../src/appletv/store');
  const emitter = (require('react-native') as { DeviceEventEmitter: typeof DeviceEventEmitter }).DeviceEventEmitter;
  return { native, appleTV, devices: () => appleTVStore.getSnapshot().devices, store: appleTVStore, emit: (devices: AppleTVDeviceInfo[]) => emitter.emit('savedDevicesChanged', { devices }) };
}

test('saved devices are there at launch, before anything is discovered', () => {
  const app = launch([tv, speaker]);
  expect(app.devices()).toEqual([tv, speaker]);
  expect(app.native.startDiscovery).not.toHaveBeenCalled();
});

test('a new name replaces the saved one and connecting adds no duplicate', () => {
  const app = launch([tv, speaker]);
  const renamed = { ...tv, name: 'Den', address: '192.0.2.77' };
  app.emit([renamed, speaker]);
  app.store.setConnection({ state: 'connected', device: renamed, airplayPaired: true });
  expect(app.devices()).toEqual([renamed, speaker]);
});

test('disconnecting keeps every device, and only forgetting removes one', async () => {
  const app = launch([tv, speaker]);
  app.store.setConnection({ state: 'connected', device: tv, airplayPaired: true });
  await app.appleTV.disconnect();
  app.store.setConnection({ state: 'disconnected' });
  expect(app.devices()).toEqual([tv, speaker]);

  await app.appleTV.forgetDevice(tv.id);
  expect(app.native.forgetDevice).toHaveBeenCalledWith(tv.id);
  expect(app.devices()).toEqual([speaker]);
});
