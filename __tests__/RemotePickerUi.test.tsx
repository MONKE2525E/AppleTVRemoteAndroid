import ReactTestRenderer from 'react-test-renderer';
import { BackHandler, DeviceEventEmitter, Linking, ScrollView } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import NativeAppleTV from '../src/specs/NativeAppleTV';
import { track } from '../src/analytics/analytics';
import { appleTVStore } from '../src/appletv/store';
import { deviceKind, isControllable, kindLabel, plainMessage } from '../src/appletv/deviceKinds';
import { getPermissionStatus, requestPermission } from '../src/appletv/permissions';
import { useAppleTV } from '../src/appletv/useAppleTV';
import { AddDevicePanel } from '../src/devices/AddDevicePanel';
import { ConnectionMessage } from '../src/devices/ConnectionMessage';
import { DevicesPanel } from '../src/devices/DevicesPanel';
import { SwipePad } from '../src/remote/SwipePad';
import { TypeField } from '../src/remote/TypeField';
import { useTextEntry } from '../src/remote/useTextEntry';
import { Button } from '../src/ui/Button';
import { Shell } from '../src/shell/Shell';
import type { AppleTVDeviceInfo, FailureCode } from '../src/appletv/types';

jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../src/analytics/analytics', () => ({ track: jest.fn(), captureCommandError: jest.fn() }));
jest.mock('../src/appletv/permissions', () => ({
  getPermissionStatus: jest.fn(async () => 'granted'),
  requestPermission: jest.fn(async () => 'granted'),
}));

function Remote() {
  const { connection } = useAppleTV();
  return <ConnectionMessage connection={connection} compact={false} />;
}
/** The add panel beside the remote's message, as on a wide screen. */
const addBeside = <><Remote /><AddDevicePanel onDone={jest.fn()} /></>;

function RokuTyping() {
  const entry = useTextEntry({ enabled: true, roku: true, rokuSessionId: 's', sessionId: 's' });
  return entry.open ? <TypeField entry={entry} /> : <Button label="Type on TV" onPress={entry.show} />;
}

const base = { address: '10.0.0.2', port: 7000, model: null, identifier: null };
const tv: AppleTVDeviceInfo = { ...base, id: 'tv', name: 'Den', kind: 'apple_tv' };
const roku: AppleTVDeviceInfo = { ...base, id: 'roku:1', name: 'Study', kind: 'roku', identifier: 'roku:1' };
const speaker: AppleTVDeviceInfo = { ...base, id: 'hp', name: 'Shelf', kind: 'homepod', controllable: true };
const fire: AppleTVDeviceInfo = { ...base, id: 'firetv:1', name: 'Loft', identifier: 'firetv:1' };

const cancelConnect = jest.fn(async () => {});
Object.assign(NativeAppleTV, { cancelConnect });

type Tree = ReactTestRenderer.ReactTestRenderer;
let tree: Tree | undefined;

const render = async (element: React.ReactElement) => {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <GestureHandlerRootView>
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
          {element}
        </SafeAreaProvider>
      </GestureHandlerRootView>,
    );
  });
  return tree!;
};
const text = () => tree!.root
  .findAll(n => (n.type as unknown) === 'Text')
  .map(n => [n.props.children].flat().join(''))
  .join('|');
const buttons = (label: string) => tree!.root.findAll(n => n.props?.accessibilityLabel === label && typeof n.props.onPress === 'function');
const press = async (label: string) => {
  await ReactTestRenderer.act(async () => { await buttons(label)[0].props.onPress(); });
};
const failed = (device: AppleTVDeviceInfo, code: FailureCode) => ({
  state: 'failed' as const, device, code, reason: 'failed to connect to /10.0.0.2 (port 7000)', stalePairing: false, canWake: false,
});
const emit = async (payload: object) => {
  await ReactTestRenderer.act(async () => { DeviceEventEmitter.emit('connectionChanged', payload); });
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getPermissionStatus).mockResolvedValue('granted');
  appleTVStore.setDevices([]);
  appleTVStore.setDiscovered([]);
  appleTVStore.setConnection({ state: 'disconnected' });
});

afterEach(async () => {
  await ReactTestRenderer.act(async () => { tree?.unmount(); });
  tree = undefined;
});

test('Cancel stops connecting, lands on the chooser and stays there', async () => {
  let finish!: () => void;
  cancelConnect.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  appleTVStore.setConnection({ state: 'connecting', device: tv });
  await render(<Remote />);
  expect(text()).toContain('Connecting to Den');
  await press('Cancel');
  expect(cancelConnect).toHaveBeenCalledTimes(1);
  expect(text()).toContain('Choose a device');
  // An event queued before native saw the cancel.
  await emit({ state: 'connecting', device: tv });
  expect(text()).not.toContain('Connecting to');
  await emit({ state: 'disconnected' });
  await ReactTestRenderer.act(async () => { finish(); });
  expect(text()).toContain('Choose a device');
});

test('Android back cancels connecting', async () => {
  const listen = jest.spyOn(BackHandler, 'addEventListener');
  appleTVStore.setConnection({ state: 'connecting', device: speaker });
  await render(<Remote />);
  const back = listen.mock.calls.at(-1)![1] as () => boolean;
  await ReactTestRenderer.act(async () => { expect(back()).toBe(true); });
  expect(cancelConnect).toHaveBeenCalledTimes(1);
  expect(text()).toContain('Choose a device');
  listen.mockRestore();
});

test('the rejection from a cancelled speaker connect is silent and starts no pairing', async () => {
  let reject!: (error: Error) => void;
  jest.mocked(NativeAppleTV.connect).mockImplementationOnce(() => new Promise<void>((_, no) => { reject = no; }));
  appleTVStore.setDiscovered([speaker]);
  await render(addBeside);
  await press('Shelf, HomePod mini');
  await emit({ state: 'connecting', device: speaker });
  await press('Cancel');
  await ReactTestRenderer.act(async () => { reject(new Error('Cancelled by user')); });
  expect(NativeAppleTV.startPairing).not.toHaveBeenCalled();
  expect(text()).not.toContain('Cancelled by user');
});

test('a speaker that refuses a direct connection falls back to a code', async () => {
  jest.mocked(NativeAppleTV.connect).mockRejectedValueOnce(new Error('Refused'));
  appleTVStore.setDiscovered([speaker]);
  await render(<AddDevicePanel onDone={jest.fn()} />);
  await press('Shelf, HomePod mini');
  expect(NativeAppleTV.startPairing).toHaveBeenCalledWith('hp');
  expect(text()).toContain('Enter the code on Shelf');
  expect(text()).toContain("No code? Press a button on the device's own remote, then try again.");
});

test('the wrong network offers Wi-Fi settings in one line and keeps the saved device', async () => {
  const intent = jest.spyOn(Linking, 'sendIntent').mockResolvedValue();
  appleTVStore.setConnection(failed(tv, 'WRONG_NETWORK'));
  await render(<Remote />);
  expect(text()).toContain("Den isn't on this Wi-Fi");
  expect(text()).toContain('Connect this phone to the same network as your TV.');
  expect(text()).not.toContain('10.0.0.2');
  expect(buttons('Try again')).toHaveLength(0);
  await press('Wi-Fi settings');
  expect(intent).toHaveBeenCalledWith('android.settings.WIFI_SETTINGS');
  await press('Devices');
  expect(NativeAppleTV.disconnect).not.toHaveBeenCalled();
});

test('an unreachable TV offers Try again and Devices with one plain message', async () => {
  appleTVStore.setConnection(failed(tv, 'UNREACHABLE'));
  await render(<Remote />);
  expect(text()).toContain("Can't reach Den");
  expect(buttons('Try again').length).toBeGreaterThan(0);
  expect(buttons('Devices').length).toBeGreaterThan(0);
  expect(text()).toContain("Check that it's on and on the same Wi-Fi as this phone.");
  expect(text()).not.toContain('10.0.0.2');
});

test.each(['ROKU_CONTROL_DISABLED', 'ROKU_CONTROL_LIMITED'] as const)('%s shows the Roku steps and retries', async code => {
  appleTVStore.setConnection(failed(roku, code));
  await render(<Remote />);
  expect(text()).toContain(code === 'ROKU_CONTROL_LIMITED' ? 'only allows limited control' : 'is blocking control');
  expect(text()).toContain('Control by mobile apps > Network access');
  await press('Try again');
  expect(NativeAppleTV.connect).toHaveBeenCalledWith('roku:1');
});

test('a rejected connect with a Roku code shows the steps in the add panel', async () => {
  jest.mocked(NativeAppleTV.connect).mockRejectedValueOnce(Object.assign(new Error('HTTP 403'), { code: 'ROKU_CONTROL_DISABLED' }));
  appleTVStore.setDiscovered([roku]);
  await render(<AddDevicePanel onDone={jest.fn()} />);
  await press('Study, Roku');
  expect(text()).toContain('Control by mobile apps > Network access');
  await press('Try again');
  expect(NativeAppleTV.connect).toHaveBeenCalledTimes(2);
});

test('an unreachable speaker does not fall back to PIN pairing', async () => {
  jest.mocked(NativeAppleTV.connect).mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'UNREACHABLE' }));
  appleTVStore.setDiscovered([speaker]);
  await render(<AddDevicePanel onDone={jest.fn()} />);
  await press('Shelf, HomePod mini');
  expect(NativeAppleTV.startPairing).not.toHaveBeenCalled();
});

test('the add screen splits TVs and speakers, scrolls, hides saved devices, and shows kinds instead of addresses', async () => {
  appleTVStore.setDevices([roku]);
  appleTVStore.setDiscovered([speaker, tv, roku, { ...base, id: 'atv', name: 'Office', kind: 'android_tv', controllable: false }]);
  await render(<AddDevicePanel onDone={jest.fn()} />);
  const shown = text();
  expect(shown).toContain('Add device');
  expect(shown.indexOf('TVs')).toBeLessThan(shown.indexOf('Speakers'));
  expect(shown).toContain('Not supported');
  expect(shown).toContain('HomePod');
  expect(shown).toContain("Don't see it?");
  expect(shown).not.toContain('Study');
  expect(shown).not.toContain('10.0.0.2');
  expect(tree!.root.findAllByType(ScrollView)).toHaveLength(1);
});

test('the add screen searches before it says nothing was found', async () => {
  jest.useFakeTimers();
  await render(<AddDevicePanel onDone={jest.fn()} />);
  expect(text()).toContain('Searching');
  await ReactTestRenderer.act(async () => { jest.advanceTimersByTime(2500); });
  expect(text()).toContain('No new devices found. Check your Wi-Fi.');
  jest.useRealTimers();
});

test('the paired list has sections, scrolls, marks the current device and offers to forget', async () => {
  appleTVStore.setDevices([speaker, tv]);
  appleTVStore.setConnection({ state: 'connected', device: tv, airplayPaired: true });
  await render(<DevicesPanel />);
  const shown = text();
  expect(shown.indexOf('TVs')).toBeLessThan(shown.indexOf('Speakers'));
  expect(shown).toContain('Add device');
  expect(tree!.root.findAllByType(ScrollView)).toHaveLength(1);
  expect(buttons('Den, Apple TV')[0].props.selected).toBe(true);
  await press('Den, Apple TV');
  expect(NativeAppleTV.connect).not.toHaveBeenCalled();
  await ReactTestRenderer.act(async () => { buttons('Shelf, HomePod mini')[0].props.onLongPress(); });
  expect(text()).toContain('Forget Shelf?');
  await press('Cancel');
  expect(NativeAppleTV.forgetDevice).not.toHaveBeenCalled();
  await press('Shelf, HomePod mini');
  expect(NativeAppleTV.connect).toHaveBeenCalledWith('hp');
});

test('a denied nearby permission shows a card; nothing prompts until Allow', async () => {
  jest.mocked(getPermissionStatus).mockResolvedValue('denied');
  await render(<AddDevicePanel onDone={jest.fn()} />);
  expect(requestPermission).not.toHaveBeenCalled();
  expect(NativeAppleTV.startDiscovery).toHaveBeenCalledTimes(1);
  await press('Allow nearby devices');
  expect(requestPermission).toHaveBeenCalledWith('nearby');
  expect(NativeAppleTV.startDiscovery).toHaveBeenCalledTimes(2);
  expect(buttons('Allow nearby devices')).toHaveLength(0);
});

test.each([
  [fire, 'fire_tv'],
  [speaker, 'homepod'],
  [roku, 'roku'],
] as const)('device_connected logs the real kind of %#', async (device, kind) => {
  appleTVStore.setConnection({ state: 'connected', device, airplayPaired: true });
  await render(<Shell />);
  expect(track).toHaveBeenCalledWith('device_connected', { kind });
});

test('Fire TVs are controllable and labelled', () => {
  expect(deviceKind({ ...fire, kind: 'apple_tv' })).toBe('fire_tv');
  expect(isControllable({ ...base, id: 'f', name: 'f', kind: 'fire_tv' })).toBe(true);
  expect(kindLabel(fire)).toBe('Fire TV');
});

test('only plain sentences reach people', () => {
  expect(plainMessage(new Error('Check the code and try again.'), 'x')).toBe('Check the code and try again.');
  for (const raw of ['java.net.SocketTimeoutException: timeout', 'failed to connect to /10.0.0.2 (port 7000)', 'ROUTING_FAILED now']) {
    expect(plainMessage(new Error(raw), 'x')).toBe('x');
  }
});

test('Roku typing stops sending after a control error', async () => {
  let reject!: (error: Error) => void;
  jest.mocked(NativeAppleTV.sendRokuEdit).mockImplementationOnce(() => new Promise<void>((_, no) => { reject = no; }));
  await render(<RokuTyping />);
  await press('Type on TV');
  const input = () => tree!.root.findByProps({ accessibilityLabel: 'Text to send to TV' });
  await ReactTestRenderer.act(async () => { input().props.onChangeText('a'); });
  await ReactTestRenderer.act(async () => { input().props.onChangeText('ab'); });
  await ReactTestRenderer.act(async () => { reject(Object.assign(new Error('x'), { code: 'ROKU_CONTROL_LIMITED' })); });
  await ReactTestRenderer.act(async () => { input().props.onChangeText('abc'); });
  expect(NativeAppleTV.sendRokuEdit).toHaveBeenCalledTimes(1);
  expect(text()).toContain('only allows limited control');
});

test('a tap where Info used to be selects instead of doing nothing', async () => {
  const { Gesture } = require('react-native-gesture-handler');
  const tap = jest.spyOn(Gesture, 'Tap');
  await render(<SwipePad />);
  await ReactTestRenderer.act(async () => { (tap.mock.results[0].value as any).handlers.onEnd({ x: 120, y: 390 }, true); });
  expect(NativeAppleTV.pressButton).toHaveBeenCalledWith('SELECT');
  tap.mockRestore();
});
