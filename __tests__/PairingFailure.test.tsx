import { useState } from 'react';
import { BackHandler } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import NativeAppleTV from '../src/specs/NativeAppleTV';
import { appleTVStore } from '../src/appletv/store';
import { useAppleTV } from '../src/appletv/useAppleTV';
import type { AppleTVDeviceInfo, ConnectionState } from '../src/appletv/types';
import { AddDevicePanel } from '../src/devices/AddDevicePanel';
import { ConnectionMessage } from '../src/devices/ConnectionMessage';
import { DevicesPanel } from '../src/devices/DevicesPanel';
import { openPanel } from '../src/shell/panels';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../src/shell/panels', () => {
  const actual = jest.requireActual('../src/shell/panels');
  return { ...actual, openPanel: jest.fn(), closePanels: jest.fn(), usePanel: () => null };
});

const roku: AppleTVDeviceInfo = { id: 'roku:1', name: 'Bedroom Roku', address: '192.0.2.10', port: 8060, model: 'Roku TV', identifier: 'roku:1' };
const otherTv: AppleTVDeviceInfo = { id: 'tv:other', name: 'Living Room Apple TV', address: '192.0.2.50', port: 7000, model: 'AppleTV6,2', identifier: null };
const failed: ConnectionState = {
  state: 'failed',
  device: roku,
  reason: 'failed to connect to /192.0.2.10 (port 8060) after 3000ms',
  stalePairing: false,
  canWake: true,
};
const failedAfterPairing: ConnectionState = {
  state: 'failed',
  device: otherTv,
  reason: 'Could not reach the TV while a VPN is active.',
  stalePairing: false,
  canWake: true,
};
const pickOtherTv = `${otherTv.name}, Apple TV`;

type Tree = ReactTestRenderer.ReactTestRenderer;
let tree: Tree | undefined;

const render = async (element: React.ReactElement) => {
  await ReactTestRenderer.act(async () => { tree = ReactTestRenderer.create(element); });
  return tree!;
};
const texts = () =>
  tree!.root.findAll(node => (node.type as unknown) === 'Text').map(node => [node.props.children].flat().join(''));
// The last match is the innermost control.
const control = (label: string) =>
  tree!.root.findAll(node => node.props?.accessibilityLabel === label && typeof node.props.onPress === 'function').at(-1)!;
const press = async (label: string) => {
  await ReactTestRenderer.act(async () => { await control(label).props.onPress(); });
};
const codeInput = () => tree!.root.findByProps({ accessibilityLabel: 'TV pairing code' });
const enterCode = async (value: string) => {
  await ReactTestRenderer.act(async () => { codeInput().props.onChangeText(value); });
};

function RemoteMessage() {
  const { connection } = useAppleTV();
  return <ConnectionMessage connection={connection} compact={false} />;
}

function AddTvWithRetryScreen() {
  const [adding, setAdding] = useState(true);
  return <>
    <RemoteMessage />
    {adding ? <AddDevicePanel onDone={() => setAdding(false)} /> : null}
  </>;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(NativeAppleTV.disconnect).mockReset().mockResolvedValue(undefined);
  appleTVStore.setDevices([]);
  appleTVStore.setDiscovered([]);
  appleTVStore.setApps([]);
  appleTVStore.setConnection({ state: 'disconnected' });
});

afterEach(async () => {
  await ReactTestRenderer.act(async () => { tree?.unmount(); });
  tree = undefined;
});

test('an unreachable TV can be skipped instead of only retried', async () => {
  appleTVStore.setConnection(failed);
  await render(<RemoteMessage />);
  expect(texts()).toEqual(expect.arrayContaining(['Try again', 'Devices']));

  await press('Devices');
  expect(NativeAppleTV.disconnect).toHaveBeenCalledTimes(1);
  expect(openPanel).toHaveBeenCalledWith('devices');
});

test('choosing another device waits for reconnect cancellation before showing the list', async () => {
  let finishDisconnect!: () => void;
  jest.mocked(NativeAppleTV.disconnect).mockReturnValue(new Promise<void>(resolve => { finishDisconnect = resolve; }));
  appleTVStore.setConnection(failed);
  await render(<RemoteMessage />);

  await press('Devices');
  expect(control('Devices').props.disabled).toBe(true);
  expect(control('Try again').props.disabled).toBe(true);
  expect(openPanel).not.toHaveBeenCalled();

  await ReactTestRenderer.act(async () => { finishDisconnect(); });
  expect(openPanel).toHaveBeenCalledWith('devices');
});

test('a failed disconnect leaves the device list closed and allows another attempt', async () => {
  jest.mocked(NativeAppleTV.disconnect).mockRejectedValueOnce(new Error('Service unavailable'));
  appleTVStore.setConnection(failed);
  await render(<RemoteMessage />);

  await press('Devices');
  expect(texts()).toContain('Service unavailable');
  expect(openPanel).not.toHaveBeenCalled();
  expect(control('Devices').props.disabled).toBe(false);
  await press('Devices');
  expect(openPanel).toHaveBeenCalledWith('devices');
});

test('adding another device stops the reconnect to the failed one first', async () => {
  let finishDisconnect!: () => void;
  jest.mocked(NativeAppleTV.disconnect).mockReturnValue(new Promise<void>(resolve => { finishDisconnect = resolve; }));
  appleTVStore.setConnection(failed);
  appleTVStore.setDiscovered([otherTv]);
  await render(<AddDevicePanel onDone={jest.fn()} />);

  await press(pickOtherTv);
  expect(NativeAppleTV.disconnect).toHaveBeenCalledTimes(1);
  expect(NativeAppleTV.startPairing).not.toHaveBeenCalled();
  await ReactTestRenderer.act(async () => { finishDisconnect(); });
  expect(NativeAppleTV.startPairing).toHaveBeenCalledWith(otherTv.id);
});

test('forgetting a failed noncurrent TV does not offer to reopen it', async () => {
  appleTVStore.setDevices([otherTv, roku]);
  appleTVStore.setConnection(failed);
  await render(<><RemoteMessage /><DevicesPanel /></>);

  await ReactTestRenderer.act(async () => { control(`${roku.name}, Roku`).props.onLongPress(); });
  await press('Forget');

  expect(NativeAppleTV.forgetDevice).toHaveBeenCalledWith(roku.id);
  expect(texts()).toContain('Choose a device');
  expect(texts()).not.toContain(roku.name);
  expect(appleTVStore.getSnapshot().connection).toEqual({ state: 'disconnected' });
  expect(appleTVStore.getSnapshot().devices).toEqual([otherTv]);
  expect(NativeAppleTV.disconnect).not.toHaveBeenCalled();
});

const stale = (device: AppleTVDeviceInfo): ConnectionState => ({ state: 'failed', device, reason: 'x', stalePairing: true, canWake: false, code: 'STALE_PAIRING' });

test('a rejected pairing asks for a new code and keeps the device', async () => {
  appleTVStore.setDevices([otherTv]);
  appleTVStore.setConnection(stale(otherTv));
  await render(<><RemoteMessage /><AddDevicePanel onDone={jest.fn()} /></>);
  expect(texts()).toContain('This pairing no longer works. Pair again to keep using it.');
  expect(texts()).not.toContain('Try again');

  await press('Pair again');
  expect(NativeAppleTV.startPairing).toHaveBeenCalledWith(otherTv.id);
  expect(NativeAppleTV.connect).not.toHaveBeenCalled();
  expect(NativeAppleTV.forgetDevice).not.toHaveBeenCalled();
  expect(appleTVStore.getSnapshot().devices).toEqual([otherTv]);
  await enterCode('1234');
  expect(NativeAppleTV.submitPin).toHaveBeenCalledWith(otherTv.id, '1234');
});

test('pairing again is asked for once, not each time the panel opens', async () => {
  appleTVStore.setConnection(stale(otherTv));
  await render(<RemoteMessage />);
  await press('Pair again');
  await ReactTestRenderer.act(async () => { tree!.unmount(); });

  await render(<AddDevicePanel onDone={jest.fn()} />);
  await press('Back');
  await ReactTestRenderer.act(async () => { tree!.unmount(); });
  await render(<AddDevicePanel onDone={jest.fn()} />);
  expect(NativeAppleTV.startPairing).toHaveBeenCalledTimes(1);
});

test('a device whose pairing is kept can be tried again', async () => {
  appleTVStore.setConnection(stale({ ...otherTv, paired: true }));
  await render(<RemoteMessage />);
  expect(texts()).toEqual(expect.arrayContaining(['Try again', 'Pair again']));
});

test('failed PIN submission clears the code and retry starts a fresh pairing', async () => {
  jest.mocked(NativeAppleTV.submitPin).mockRejectedValueOnce(new Error('Could not reach the TV while a VPN is active.'));
  appleTVStore.setDiscovered([otherTv]);
  const onDone = jest.fn();
  await render(<AddDevicePanel onDone={onDone} />);

  await press(pickOtherTv);
  expect(NativeAppleTV.startPairing).toHaveBeenCalledTimes(1);
  await enterCode('123');
  expect(NativeAppleTV.submitPin).not.toHaveBeenCalled();
  await enterCode('1234');
  expect(NativeAppleTV.submitPin).toHaveBeenCalledWith(otherTv.id, '1234');

  expect(tree!.root.findAllByProps({ accessibilityLabel: 'TV pairing code' })).toHaveLength(0);
  expect(texts()).toContain('Could not reach the TV while a VPN is active.');
  expect(texts()).toContain('Try again');

  jest.mocked(NativeAppleTV.startPairing).mockRejectedValueOnce(new Error('TV still unreachable'));
  await press('Retry pairing');
  expect(NativeAppleTV.startPairing).toHaveBeenCalledTimes(2);
  expect(texts()).toContain('TV still unreachable');
  expect(texts()).toContain('Try again');

  let finishRetry!: () => void;
  jest.mocked(NativeAppleTV.startPairing).mockImplementationOnce(() => new Promise<void>(resolve => { finishRetry = resolve; }));
  await press('Retry pairing');
  expect(control('Retry pairing').props.disabled).toBe(true);
  await press('Back');
  expect(NativeAppleTV.cancelPairing).not.toHaveBeenCalled();
  await ReactTestRenderer.act(async () => { finishRetry(); });
  expect(NativeAppleTV.startPairing).toHaveBeenCalledTimes(3);
  expect(codeInput().props.value).toBe('');
  expect(onDone).not.toHaveBeenCalled();
});

test('Android back leaves the code step and cancels pairing', async () => {
  const listen = jest.spyOn(BackHandler, 'addEventListener');
  appleTVStore.setDiscovered([otherTv]);
  await render(<AddDevicePanel onDone={jest.fn()} />);
  await press(pickOtherTv);
  const back = listen.mock.calls.at(-1)![1] as () => boolean;
  await ReactTestRenderer.act(async () => { expect(back()).toBe(true); });
  expect(NativeAppleTV.cancelPairing).toHaveBeenCalledWith(otherTv.id);
  expect(texts()).toContain('Add device');
  listen.mockRestore();
});

test('a panel closed while pairing starts cancels the late pairing', async () => {
  let started!: () => void;
  jest.mocked(NativeAppleTV.startPairing).mockImplementationOnce(() => new Promise<void>(resolve => { started = resolve; }));
  appleTVStore.setDiscovered([otherTv]);
  const onDone = jest.fn();
  await render(<AddDevicePanel onDone={onDone} />);
  await press(pickOtherTv);
  await ReactTestRenderer.act(async () => { tree!.unmount(); });
  expect(NativeAppleTV.stopDiscovery).toHaveBeenCalled();
  await ReactTestRenderer.act(async () => { started(); });
  expect(NativeAppleTV.cancelPairing).toHaveBeenCalledWith(otherTv.id);
  expect(onDone).not.toHaveBeenCalled();
});

test('adding closes after PIN acceptance and the remote shows the connection retry state', async () => {
  jest.mocked(NativeAppleTV.submitPin).mockImplementationOnce(async () => {
    appleTVStore.setConnection(failedAfterPairing);
    return true;
  });
  appleTVStore.setDiscovered([otherTv]);
  await render(<AddTvWithRetryScreen />);

  await press(pickOtherTv);
  await enterCode('1234');

  expect(appleTVStore.getSnapshot().connection).toEqual(failedAfterPairing);
  expect(texts()).toContain('Try again');
  expect(texts()).not.toContain('Add device');
  expect(NativeAppleTV.startPairing).toHaveBeenCalledTimes(1);
  expect(NativeAppleTV.submitPin).toHaveBeenCalledTimes(1);
});
