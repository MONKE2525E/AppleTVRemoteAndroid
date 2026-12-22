import ReactTestRenderer from 'react-test-renderer';
import { BackHandler, DeviceEventEmitter, ScrollView } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import NativeAppleTV from '../src/specs/NativeAppleTV';
import { track } from '../src/analytics/analytics';
import { appleTVStore } from '../src/appletv/store';
import { deviceKind, isControllable, kindLabel, plainMessage } from '../src/appletv/deviceKinds';
import { getPermissionStatus, requestPermission } from '../src/appletv/permissions';
import { AddAppleTvModal } from '../src/components/AddAppleTvModal';
import { TextEntryPrompt } from '../src/components/TextEntry';
import { TopBar } from '../src/components/TopBar';
import { RemoteScreen } from '../src/remote/RemoteScreen';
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
const buttons = (label: string) => tree!.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
const press = async (label: string) => {
  await ReactTestRenderer.act(async () => { await buttons(label)[0].props.onPress(); });
};
const failed = (device: AppleTVDeviceInfo, code: FailureCode) => ({
  state: 'failed' as const, device, code, reason: 'failed to connect to /10.0.0.2 (port 7000)', stalePairing: false, canWake: false,
});
const emit = async (payload: object) => {
  await ReactTestRenderer.act(async () => { DeviceEventEmitter.emit('connectionChanged', payload); });
};
const setConnection = async (connection: Parameters<typeof appleTVStore.setConnection>[0]) => {
  await ReactTestRenderer.act(async () => { appleTVStore.setConnection(connection); });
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

test.each(['Cancel', 'Switch TV'])('%s stops connecting, lands in the picker and stays there', async label => {
  let finish!: () => void;
  cancelConnect.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  appleTVStore.setDiscovered([tv]);
  appleTVStore.setConnection({ state: 'connecting', device: tv });
  await render(<RemoteScreen />);
  expect(text()).toContain('Connecting to Den…');
  await press(label);
  expect(cancelConnect).toHaveBeenCalledTimes(1);
  expect(text()).toContain('Choose a device');
  // An event queued before native saw the cancel.
  await emit({ state: 'connecting', device: tv });
  expect(text()).not.toContain('Connecting to');
  await emit({ state: 'disconnected' });
  await ReactTestRenderer.act(async () => { finish(); });
  expect(text()).toContain('Choose a device');
});

test('Android back cancels, and a speaker says Switch device', async () => {
  const listen = jest.spyOn(BackHandler, 'addEventListener');
  appleTVStore.setConnection({ state: 'connecting', device: speaker });
  await render(<RemoteScreen />);
  expect(buttons('Switch device').length).toBeGreaterThan(0);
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
  await render(<RemoteScreen />);
  await ReactTestRenderer.act(async () => { void buttons('Pair with Shelf')[0].props.onPress(); });
  await emit({ state: 'connecting', device: speaker });
  await press('Cancel');
  await ReactTestRenderer.act(async () => { reject(new Error('Cancelled by user')); });
  expect(NativeAppleTV.startPairing).not.toHaveBeenCalled();
  expect(text()).not.toContain('Cancelled by user');
});

test('the wrong network goes straight to the picker with one line', async () => {
  appleTVStore.setConnection(failed(tv, 'WRONG_NETWORK'));
  await render(<RemoteScreen />);
  expect(text()).toContain('Choose a device');
  expect(text()).toContain("Your TV isn't on this Wi-Fi network.");
  expect(text()).not.toContain('10.0.0.2');
});

test('an unreachable TV offers Retry and Switch TV with one plain message', async () => {
  appleTVStore.setConnection(failed(tv, 'UNREACHABLE'));
  await render(<RemoteScreen />);
  expect(buttons('Retry').length).toBeGreaterThan(0);
  expect(buttons('Switch TV').length).toBeGreaterThan(0);
  expect(text()).toContain("Check that it's on and on the same Wi-Fi as this phone.");
  expect(text()).not.toContain('10.0.0.2');
});

test.each(['ROKU_CONTROL_DISABLED', 'ROKU_CONTROL_LIMITED'] as const)('%s shows the Roku steps and retries', async code => {
  appleTVStore.setConnection(failed(roku, code));
  await render(<RemoteScreen />);
  expect(text()).toContain(code === 'ROKU_CONTROL_LIMITED' ? 'only allows limited control' : 'is blocking control');
  expect(text()).toContain('Control by mobile apps > Network access');
  await press('Try again');
  expect(NativeAppleTV.connect).toHaveBeenCalledWith('roku:1');
});

test('a rejected connect with a Roku code shows the steps in the picker', async () => {
  jest.mocked(NativeAppleTV.connect).mockRejectedValueOnce(Object.assign(new Error('HTTP 403'), { code: 'ROKU_CONTROL_DISABLED' }));
  appleTVStore.setDiscovered([roku]);
  await render(<RemoteScreen />);
  await press('Pair with Study');
  expect(text()).toContain('Control by mobile apps > Network access');
  await press('Try again');
  expect(NativeAppleTV.connect).toHaveBeenCalledTimes(2);
});

test('an unreachable speaker does not fall back to PIN pairing', async () => {
  jest.mocked(NativeAppleTV.connect).mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'UNREACHABLE' }));
  appleTVStore.setDiscovered([speaker]);
  await render(<RemoteScreen />);
  await press('Pair with Shelf');
  expect(NativeAppleTV.startPairing).not.toHaveBeenCalled();
});

test('the add screen splits TVs and speakers, scrolls, and shows kinds instead of addresses', async () => {
  appleTVStore.setDiscovered([speaker, tv, { ...base, id: 'atv', name: 'Office', kind: 'android_tv', controllable: false }]);
  await render(<AddAppleTvModal visible onClose={jest.fn()} />);
  const shown = text();
  expect(shown).toContain('Add device');
  expect(shown.indexOf('TVs')).toBeLessThan(shown.indexOf('Speakers'));
  expect(shown).toContain('Not supported yet');
  expect(shown).toContain('HomePod');
  expect(shown).not.toContain('10.0.0.2');
  expect(tree!.root.findAllByType(ScrollView)).toHaveLength(1);
});

test('the paired list has sections and scrolls', async () => {
  await render(
    <TopBar devices={[speaker, tv]} connectedDevice={tv} muted={false} selectorOpen progress={{ value: 1 } as never}
      scale={1} listMaxHeight={300} onToggleSelector={jest.fn()} onSelectDevice={jest.fn()} onFindDevices={jest.fn()}
      onRequestDeleteDevice={jest.fn()} onToggleMute={jest.fn()} onPower={jest.fn()} />,
  );
  const shown = text();
  expect(shown.indexOf('TVs')).toBeLessThan(shown.indexOf('Speakers'));
  expect(shown).toContain('Add device');
  expect(tree!.root.findByType(ScrollView).props.style).toEqual({ maxHeight: 300 });
  expect(buttons('Apple TV: Den. Double tap to change device.').length).toBeGreaterThan(0);
  expect(buttons('Remove Shelf').length).toBeGreaterThan(0);
});

test('a denied nearby permission shows a card; nothing prompts until Allow', async () => {
  jest.mocked(getPermissionStatus).mockResolvedValue('denied');
  await render(<RemoteScreen />);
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
  await render(<RemoteScreen />);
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
  await render(<TextEntryPrompt roku rokuSessionId="s" />);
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
  const { TouchSurface } = require('../src/components/TouchSurface');
  await render(
    <TouchSurface width={320} height={400} borderRadius={24} scale={1} showContextualIcons onSkipBack={jest.fn()} onSkipForward={jest.fn()} />,
  );
  await ReactTestRenderer.act(async () => { (tap.mock.results[0].value as any).handlers.onEnd({ x: 120, y: 390 }, true); });
  expect(NativeAppleTV.pressButton).toHaveBeenCalledWith('SELECT');
  await setConnection({ state: 'disconnected' });
  tap.mockRestore();
});
