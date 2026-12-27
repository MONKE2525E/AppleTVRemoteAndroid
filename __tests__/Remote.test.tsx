import Renderer, { act } from 'react-test-renderer';
import { BackHandler, DeviceEventEmitter, View } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import NativeAppleTV from '../src/specs/NativeAppleTV';
import NativeHaptics from '../src/specs/NativeHaptics';
import { appleTVStore } from '../src/appletv/store';
import type { AppleTVDeviceInfo, DeviceKind } from '../src/appletv/types';
import { AddDevicePanel } from '../src/devices/AddDevicePanel';
import { usePull, type Pull } from '../src/remote/PullHandle';
import { SwipePad } from '../src/remote/SwipePad';
import { setInputMode, setRemoteSide } from '../src/settings/preferences';
import { canHold } from '../src/remote/holds';
import { MiniTv } from '../src/mini/MiniTv';
import { closePanels, openPanel } from '../src/shell/panels';
import { Shell } from '../src/shell/Shell';
import { Press } from '../src/ui/Press';
import { Sheet, SheetScroll, type SheetMotion } from '../src/ui/Sheet';

jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../src/analytics/analytics', () => ({ track: jest.fn(), captureCommandError: jest.fn(), isAnalyticsEnabled: () => false }));
let mockWindow = { width: 412, height: 915, scale: 1, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));

const device = (kind: DeviceKind, extra: Partial<AppleTVDeviceInfo> = {}): AppleTVDeviceInfo =>
  ({ id: kind, name: 'Den', address: '10.0.0.2', port: 7000, model: null, identifier: null, kind, ...extra });
const connect = (target: AppleTVDeviceInfo) => appleTVStore.setConnection({ state: 'connected', device: target, airplayPaired: true });
const movie = { title: 'Film', artist: null, album: null, appName: null, playbackState: 'playing' as const, duration: 3000, elapsedTime: 600 };

let tree: Renderer.ReactTestRenderer;
const wrap = (children: React.ReactNode) => (
  <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 412, height: 915 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>{children}</SafeAreaProvider>
);
const render = async (children: React.ReactNode = <Shell key="shell" />) => {
  await act(async () => { tree = Renderer.create(wrap(children)); });
  await act(async () => {
    tree.root.findAll(n => n.type === View && typeof n.props.onLayout === 'function')
      .forEach(n => n.props.onLayout({ persist() {}, nativeEvent: { layout: { x: 0, y: 0, width: 380, height: 600 } } }));
  });
};
const controls = (label: string) => tree.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
const press = async (label: string, prop: 'onPress' | 'onLongPress' = 'onPress') => {
  expect(controls(label).length).toBeGreaterThan(0);
  await act(async () => { controls(label)[0].props[prop](); });
};
const text = () => tree.root.findAll(n => (n.type as unknown) === 'Text').map(n => [n.props.children].flat().join('')).join('|');

beforeEach(() => {
  jest.clearAllMocks();
  mockWindow = { ...mockWindow, width: 412, height: 915 };
  appleTVStore.setDevices([]);
  appleTVStore.setConnection({ state: 'disconnected' });
  appleTVStore.setPlayback(null);
  appleTVStore.setVolume(null);
});
afterEach(async () => {
  await act(async () => {
    tree.unmount();
    closePanels();
    setInputMode('swipe');
    setRemoteSide('right');
  });
  jest.restoreAllMocks();
});

test('the keys send their commands, and home can be held', async () => {
  connect(device('apple_tv'));
  await render();
  await press('Back');
  await press('TV Home');
  await press('TV Home', 'onLongPress');
  await press('Mute');
  await press('Unmute');
  await press('Power');
  await press('Power');
  expect(jest.mocked(NativeAppleTV.pressButton).mock.calls).toEqual([['MENU'], ['HOME']]);
  expect(NativeAppleTV.holdButton).toHaveBeenCalledWith('HOME');
  expect(jest.mocked(NativeAppleTV.setMuted).mock.calls).toEqual([[true], [false]]);
  expect(NativeAppleTV.sleep).toHaveBeenCalledTimes(1);
  expect(NativeAppleTV.wake).toHaveBeenCalledWith('apple_tv');
});

test('skipping appears only while something plays, and Rokus get key presses', async () => {
  connect(device('roku'));
  await render();
  expect(controls('Rewind')).toHaveLength(0);
  await act(async () => { appleTVStore.setPlayback(movie); });
  await press('Rewind');
  await press('Fast forward');
  expect(jest.mocked(NativeAppleTV.pressButton).mock.calls).toEqual([['REWIND'], ['FAST_FORWARD']]);
  // A Roku can't skip by a number of seconds, so there is nothing to spin.
  expect(controls('Rewind')[0].props.onLongPress).toBeUndefined();
});

test('holding a skip button opens the ring, which skips by the ticks it was spun', async () => {
  connect(device('apple_tv'));
  appleTVStore.setPlayback(movie);
  await render();
  const pan = jest.spyOn(Gesture, 'Pan');
  await press('Skip forward 10 seconds', 'onLongPress');
  expect(text()).toContain('Spin to skip');
  expect(controls('Skip forward 10 seconds')).toHaveLength(0);
  const { handlers } = pan.mock.results.at(-1)!.value;
  // From the top to the right-hand side: a quarter turn, six ticks.
  await act(async () => { handlers.onStart({ x: 142, y: 0 }); });
  await act(async () => { handlers.onUpdate({ x: 284, y: 142 }); });
  expect(text()).toContain('11:00');
  expect(text()).toContain('+1:00');
  expect(NativeAppleTV.skipBy).not.toHaveBeenCalled();
  await act(async () => { handlers.onFinalize({}, true); });
  expect(jest.mocked(NativeAppleTV.skipBy).mock.calls).toEqual([[60]]);
  expect(text()).toContain('11:00');
  // A touch taken over by the system skips nothing.
  await act(async () => { handlers.onStart({ x: 142, y: 0 }); });
  await act(async () => { handlers.onUpdate({ x: 284, y: 142 }); });
  await act(async () => { handlers.onFinalize({}, false); });
  expect(NativeAppleTV.skipBy).toHaveBeenCalledTimes(1);
  await press('Done');
  expect(controls('Skip forward 10 seconds').length).toBeGreaterThan(0);
});

test('a Fire TV has a play or pause toggle, power, settings and apps, but no mute', async () => {
  connect(device('fire_tv'));
  await render();
  expect(controls('Play or pause').length).toBeGreaterThan(0);
  expect(controls('Settings').length).toBeGreaterThan(0);
  expect(controls('Mute')).toHaveLength(0);
  // The TV can be turned off or on elsewhere, so every press is the TV's own toggle.
  await press('Power');
  await press('Power');
  expect(jest.mocked(NativeAppleTV.pressButton).mock.calls).toEqual([['POWER'], ['POWER']]);
  expect(NativeAppleTV.sleep).not.toHaveBeenCalled();
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Open apps' })).not.toHaveLength(0);
});

test('a Fire TV that can change the volume has a mute button', async () => {
  connect(device('fire_tv'));
  appleTVStore.setCapabilities({ play: true, pause: true, nextTrack: false, previousTrack: false, volume: true, skipForward: false, skipBackward: false });
  await render();
  await press('Mute');
  expect(NativeAppleTV.setMuted).toHaveBeenCalledWith(true);
});

test('a speaker shows its track and volume, and follows a change made elsewhere', async () => {
  connect(device('homepod'));
  appleTVStore.setPlayback({ ...movie, title: 'Song', artist: 'Band' });
  appleTVStore.setVolume(0.4);
  await render();
  expect(text()).toContain('Song');
  expect(text()).toContain('Band');
  await press('Next');
  await press('Previous');
  expect(jest.mocked(NativeAppleTV.pressButton).mock.calls).toEqual([['NEXT'], ['PREVIOUS']]);
  const slider = () => tree.root.findAll(n => n.props.accessibilityLabel === 'Volume' && n.props.onAccessibilityAction)[0];
  expect(slider().props.accessibilityValue.now).toBe(40);
  await act(async () => { slider().props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }); });
  expect(NativeAppleTV.setVolume).toHaveBeenCalledWith(0.45);
  await act(async () => { appleTVStore.setVolume(0); });
  expect(controls('Unmute').length).toBeGreaterThan(0);
  await act(async () => { appleTVStore.setVolume(0.3); });
  expect(controls('Mute').length).toBeGreaterThan(0);
});

test('the buttons layout sends arrows and select', async () => {
  setInputMode('buttons');
  connect(device('apple_tv'));
  await render();
  for (const label of ['Up', 'Down', 'Left', 'Right', 'Select']) await press(label);
  expect(jest.mocked(NativeAppleTV.pressButton).mock.calls.flat()).toEqual(['UP', 'DOWN', 'LEFT', 'RIGHT', 'SELECT']);
});

test.each(['Up', 'Down', 'Left', 'Right'])('holding %s keeps it down until the finger lifts', async label => {
  setInputMode('buttons');
  connect(device('apple_tv'));
  await render();
  await act(async () => { controls(label)[0].props.onHold(true); });
  expect(jest.mocked(NativeAppleTV.startHold).mock.calls).toEqual([[label.toUpperCase()]]);
  expect(NativeAppleTV.endHold).not.toHaveBeenCalled();
  await act(async () => { controls(label)[0].props.onHold(false); });
  expect(jest.mocked(NativeAppleTV.endHold).mock.calls).toEqual([[label.toUpperCase()]]);
  expect(NativeAppleTV.pressButton).not.toHaveBeenCalled();
});

test('a held button comes up when it disappears or stops working, and only once', async () => {
  const longPress = jest.spyOn(Gesture, 'LongPress');
  const onHold = jest.fn();
  await render(<Press onHold={onHold} />);
  const last = () => longPress.mock.results.at(-1)!.value.handlers;
  await act(async () => { last().onStart({}); });
  await act(async () => { tree.update(wrap(<Press onHold={onHold} disabled />)); });
  expect(onHold.mock.calls).toEqual([[true], [false]]);
  await act(async () => { tree.update(wrap(<Press onHold={onHold} />)); });
  await act(async () => { last().onStart({}); last().onFinalize({}); });
  await act(async () => { last().onFinalize({}); });
  expect(onHold.mock.calls.slice(2)).toEqual([[true], [false]]);
  await act(async () => { last().onStart({}); });
  await act(async () => { tree.unmount(); });
  expect(onHold.mock.calls.slice(4)).toEqual([[true], [false]]);
});

test('holding OK is a long select, in both remotes', async () => {
  setInputMode('buttons');
  connect(device('apple_tv'));
  await render();
  await press('Select', 'onLongPress');
  await act(async () => { tree.unmount(); });
  await render(<MiniTv remote swipes={false} onRemote={jest.fn()} />);
  await press('Select', 'onLongPress');
  expect(jest.mocked(NativeAppleTV.holdButton).mock.calls).toEqual([['SELECT'], ['SELECT']]);
  expect(NativeAppleTV.pressButton).not.toHaveBeenCalled();
});

test('holding the touchpad is a long select that can be felt', async () => {
  const longPress = jest.spyOn(Gesture, 'LongPress');
  await render(<SwipePad />);
  await act(async () => { longPress.mock.results[0].value.handlers.onStart({ x: 100, y: 100 }); });
  const pad = tree.root.findAll(n => n.props.accessibilityLabel === 'Touchpad' && n.props.onAccessibilityAction)[0];
  await act(async () => { pad.props.onAccessibilityAction({ nativeEvent: { actionName: 'longpress' } }); });
  expect(jest.mocked(NativeAppleTV.holdButton).mock.calls).toEqual([['SELECT'], ['SELECT']]);
  expect(NativeAppleTV.pressButton).not.toHaveBeenCalled();
  expect(NativeHaptics.impact).toHaveBeenCalledWith('heavy');
});

test.each([
  ['apple_tv', { 'TV Home': 'HOME', Back: 'MENU', Play: 'PLAY_PAUSE' }],
  ['android_tv', { 'TV Home': 'HOME', Back: 'MENU', Power: 'POWER' }],
  ['fire_tv', { 'TV Home': 'HOME' }],
  ['roku', {}],
] as const)('a %s holds the buttons its own remote holds, and the rest are ordinary presses', async (kind, holds) => {
  connect(device(kind));
  await render();
  const named = [['TV Home'], ['Back'], ['Power'], ['Play', 'Play or pause'], ['Mute']].map(names => names.find(name => controls(name).length > 0));
  for (const name of named) {
    if (!name) continue;
    const button = (holds as Record<string, string>)[name];
    if (!button) { expect(controls(name)[0].props.onLongPress).toBeUndefined(); continue; }
    await press(name, 'onLongPress');
    expect(NativeAppleTV.holdButton).toHaveBeenLastCalledWith(button);
  }
  expect(NativeAppleTV.holdButton).toHaveBeenCalledTimes(Object.keys(holds).length);
  expect(canHold(null, 'HOME')).toBe(false);
});

test('a short swipe is one arrow, and the pad works without sight', async () => {
  const pan = jest.spyOn(Gesture, 'Pan');
  await render(<SwipePad />);
  const { handlers } = pan.mock.results[0].value;
  // The arrow goes as the swipe starts, measured from where the finger went down, however short.
  handlers.onBegin({ x: 100, y: 100 });
  handlers.onStart({ x: 126, y: 100 });
  for (const to of [160, 235]) handlers.onUpdate({ x: to, y: 100 });
  handlers.onFinalize({});
  handlers.onBegin({ x: 100, y: 100 });
  handlers.onStart({ x: 82, y: 81 });
  expect(jest.mocked(NativeAppleTV.pressButton).mock.calls).toEqual([['RIGHT'], ['UP']]);
  const pad = tree.root.findAll(n => n.props.accessibilityLabel === 'Touchpad' && n.props.onAccessibilityAction)[0];
  pad.props.onAccessibilityAction({ nativeEvent: { actionName: 'left' } });
  pad.props.onAccessibilityTap();
  expect(jest.mocked(NativeAppleTV.pressButton).mock.calls.slice(2)).toEqual([['LEFT'], ['SELECT']]);
});

test('a swipe across the pad is a few arrows, along one axis, and going back steps back', async () => {
  const pan = jest.spyOn(Gesture, 'Pan');
  await render(<SwipePad />);
  const { handlers } = pan.mock.results[0].value;
  const sent = async () => {
    await act(async () => { await new Promise<void>(resolve => { setImmediate(() => resolve()); }); });
    return jest.mocked(NativeAppleTV.pressButton).mock.calls.splice(0).flat();
  };
  handlers.onBegin({ x: 20, y: 200 });
  handlers.onStart({ x: 46, y: 200 });
  for (let x = 50; x <= 340; x += 10) handlers.onUpdate({ x, y: 200 + x });
  expect(await sent()).toEqual(['RIGHT', 'RIGHT', 'RIGHT']);
  for (let x = 340; x >= 150; x -= 10) handlers.onUpdate({ x, y: 200 });
  expect(await sent()).toEqual(['LEFT']);
  // A fast one that skips most of the way counts the same.
  handlers.onBegin({ x: 200, y: 400 });
  handlers.onStart({ x: 200, y: 290 });
  handlers.onUpdate({ x: 200, y: 140 });
  expect(await sent()).toEqual(['UP', 'UP', 'UP']);
});

test('arrows a slow TV has not got to are dropped', async () => {
  const pan = jest.spyOn(Gesture, 'Pan');
  const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
  let answer!: () => void;
  jest.mocked(NativeAppleTV.pressButton).mockReturnValueOnce(new Promise<void>(resolve => { answer = resolve; }));
  await render(<SwipePad />);
  const { handlers } = pan.mock.results[0].value;
  handlers.onBegin({ x: 20, y: 200 });
  handlers.onStart({ x: 46, y: 200 });
  handlers.onUpdate({ x: 340, y: 200 });
  now.mockReturnValue(2000);
  await act(async () => { answer(); await new Promise<void>(resolve => { setImmediate(() => resolve()); }); });
  expect(jest.mocked(NativeAppleTV.pressButton).mock.calls).toEqual([['RIGHT']]);
});

test.each(['a new touch', 'leaving the pad'])('arrows still waiting are dropped by %s', async what => {
  const pan = jest.spyOn(Gesture, 'Pan');
  let answer!: () => void;
  jest.mocked(NativeAppleTV.pressButton).mockReturnValueOnce(new Promise<void>(resolve => { answer = resolve; }));
  await render(<SwipePad />);
  const { handlers } = pan.mock.results[0].value;
  handlers.onBegin({ x: 20, y: 200 });
  handlers.onStart({ x: 46, y: 200 });
  handlers.onUpdate({ x: 340, y: 200 });
  if (what === 'a new touch') {
    handlers.onBegin({ x: 340, y: 200 });
    handlers.onStart({ x: 310, y: 200 });
  } else await act(async () => { tree.unmount(); });
  await act(async () => { answer(); await new Promise<void>(resolve => { setImmediate(() => resolve()); }); });
  expect(jest.mocked(NativeAppleTV.pressButton).mock.calls).toEqual(what === 'a new touch' ? [['RIGHT'], ['LEFT']] : [['RIGHT']]);
});

const motionAt = (progress: number) => ({ progress: { value: progress }, height: { value: 100 }, target: { value: Math.round(progress) } }) as unknown as SheetMotion;

function Pulled(props: Pull) {
  usePull(props, true, 600);
  return null;
}

test('a cancelled pull leaves the apps closed, and a long enough one opens them', async () => {
  const pan = jest.spyOn(Gesture, 'Pan');
  const motion = motionAt(0);
  const onSettle = jest.fn();
  await render(<Pulled motion={motion} onPull={jest.fn()} onSettle={onSettle} />);
  const { handlers } = pan.mock.results[0].value;
  // Never started: nothing to undo.
  handlers.onFinalize({}, false);
  expect(onSettle).not.toHaveBeenCalled();
  handlers.onStart({});
  handlers.onUpdate({ translationY: -45 });
  expect(motion.progress.value).toBe(0.45);
  handlers.onEnd({ velocityY: -900 }, false);
  handlers.onFinalize({}, false);
  expect(onSettle.mock.calls).toEqual([[false]]);
  expect(motion.progress.value).toBe(0);
  handlers.onStart({});
  handlers.onUpdate({ translationY: -45 });
  handlers.onEnd({ velocityY: 0 }, true);
  handlers.onFinalize({}, true);
  expect(onSettle.mock.calls).toEqual([[false], [true]]);
  expect(motion.progress.value).toBe(1);
});

test('a sheet closes when dragged down and returns when the drag is cancelled', async () => {
  const pan = jest.spyOn(Gesture, 'Pan');
  const motion = motionAt(1);
  const onClose = jest.fn();
  await render(<Sheet motion={motion} open title="Apps" onClose={onClose}>{null}</Sheet>);
  motion.height.value = 100;
  const { handlers } = pan.mock.results[0].value;
  handlers.onStart({});
  handlers.onUpdate({ translationY: 60 });
  handlers.onEnd({ velocityY: 0 }, false);
  handlers.onFinalize({}, false);
  expect(motion.progress.value).toBe(1);
  expect(onClose).not.toHaveBeenCalled();
  handlers.onStart({});
  handlers.onUpdate({ translationY: 60 });
  handlers.onEnd({ velocityY: 0 }, true);
  handlers.onFinalize({}, true);
  expect(motion.progress.value).toBe(0);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('dragging a sheet by its list closes it with a short flick, but scrolls the list unless it is at the top', async () => {
  const pan = jest.spyOn(Gesture, 'Pan');
  const motion = motionAt(1);
  const onClose = jest.fn();
  await render(<Sheet motion={motion} open title="Apps" onClose={onClose}><SheetScroll testID="list" /></Sheet>);
  motion.height.value = 800;
  const { handlers } = pan.mock.results[1].value;
  const fail = jest.fn();
  const scrollTo = (y: number) => tree.root.findAllByProps({ testID: 'list' }).find(n => n.props.onScroll)!.props.onScroll({ nativeEvent: { contentOffset: { y } } });
  handlers.onTouchesDown({}, { fail });
  expect(fail).not.toHaveBeenCalled();
  scrollTo(40);
  handlers.onTouchesDown({}, { fail });
  expect(fail).toHaveBeenCalledTimes(1);
  handlers.onStart({});
  handlers.onUpdate({ translationY: 50 });
  handlers.onEnd({ velocityY: 600 }, true);
  handlers.onFinalize({}, true);
  expect(motion.progress.value).toBe(0);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('on a phone settings cover the remote, and Android back returns to it', async () => {
  connect(device('apple_tv'));
  await render();
  const listen = jest.spyOn(BackHandler, 'addEventListener');
  await press('Settings');
  expect(text()).toContain('Permissions');
  const back = listen.mock.calls.at(-1)![1] as () => boolean;
  await act(async () => { expect(back()).toBe(true); });
  expect(text()).not.toContain('Permissions');
});

test('unfolded, apps sit beside the remote and swapping sides moves both', async () => {
  mockWindow = { ...mockWindow, width: 840, height: 870 };
  appleTVStore.setConnection({ state: 'connected', device: device('roku'), airplayPaired: true });
  appleTVStore.setApps([{ name: 'Films', bundleId: '1' }]);
  await render();
  expect(text()).toContain('Films');
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Open apps' })).toHaveLength(0);
  const lefts = () => tree.root.findAll(n => n.type === View).flatMap(n => {
    const style = Object.assign({}, ...[n.props.style].flat(Infinity).filter(Boolean));
    return style.width === 420 && style.left !== undefined ? [style.left] : [];
  });
  expect(lefts()[0]).toBe(420);
  await act(async () => { setRemoteSide('left'); });
  expect(lefts()[0]).toBe(0);
  await press('Settings');
  // The remote stays usable next to them.
  expect(text()).toContain('Permissions');
  await press('Back');
});

test('picking a device to add keeps the panel while it connects', async () => {
  let refuse!: (error: Error) => void;
  jest.mocked(NativeAppleTV.connect).mockImplementationOnce(() => new Promise<void>((_, no) => { refuse = no; }));
  const speaker = device('homepod');
  appleTVStore.setDiscovered([speaker]);
  await render();
  await press('Den, HomePod mini');
  await act(async () => { appleTVStore.setConnection({ state: 'connecting', device: speaker }); });
  expect(tree.root.findAllByType(AddDevicePanel)).toHaveLength(1);
  await act(async () => { refuse(new Error('Refused')); });
  expect(NativeAppleTV.startPairing).toHaveBeenCalledWith('homepod');
  expect(text()).toContain('Enter the code on Den');
});

test('while typing, the text field stays above the keyboard and Android back ends it', async () => {
  connect(device('roku'));
  await render();
  const listen = jest.spyOn(BackHandler, 'addEventListener');
  await press('Type on TV');
  const height = () => tree.root.findAll(n => n.type === View).map(n => Object.assign({}, ...[n.props.style].flat(Infinity).filter(Boolean)))
    .find(style => style.width === 412 && style.left === 0)!.height;
  expect(height()).toBe(915);
  await act(async () => { DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { screenX: 0, screenY: 580, width: 412, height: 311 } }); });
  expect(height()).toBe(580);
  const back = listen.mock.calls.at(-1)![1] as () => boolean;
  await act(async () => { expect(back()).toBe(true); });
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Text to send to TV' })).toHaveLength(0);
  await act(async () => { DeviceEventEmitter.emit('keyboardDidHide', {}); });
  expect(height()).toBe(915);
});

test('Android back leaves the add device screen after a device was picked', async () => {
  connect(device('roku'));
  appleTVStore.setDevices([device('roku')]);
  appleTVStore.setDiscovered([device('homepod', { name: 'Attic' })]);
  jest.mocked(NativeAppleTV.connect).mockRejectedValueOnce(new Error('Refused'));
  await render();
  const listen = jest.spyOn(BackHandler, 'addEventListener');
  await act(async () => { openPanel('add'); });
  const back = listen.mock.calls[0][1] as () => boolean;
  await press('Attic, HomePod mini');
  expect(text()).toContain('Enter the code on Attic');
  const code = listen.mock.calls.at(-1)![1] as () => boolean;
  await act(async () => { expect(code()).toBe(true); });
  await act(async () => { expect(back()).toBe(true); });
  expect(text()).not.toContain('Add device');
});

test('folding the phone keeps the pairing code being entered', async () => {
  appleTVStore.setDiscovered([device('homepod', { name: 'Attic' })]);
  jest.mocked(NativeAppleTV.connect).mockRejectedValueOnce(new Error('Refused'));
  await render();
  await press('Attic, HomePod mini');
  await act(async () => { tree.root.findByProps({ keyboardType: 'number-pad' }).props.onChangeText('12'); });
  for (const width of [840, 412]) {
    mockWindow = { ...mockWindow, width };
    await act(async () => { tree.update(wrap(<Shell key="shell" />)); });
    expect(tree.root.findByProps({ keyboardType: 'number-pad' }).props.value).toBe('12');
  }
  expect(NativeAppleTV.cancelPairing).not.toHaveBeenCalled();
});

test('an update that repeats the last position does not turn the clock back', () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
  appleTVStore.setPlayback(movie);
  now.mockReturnValue(9000);
  appleTVStore.setPlayback({ ...movie, artist: 'Someone' });
  expect(appleTVStore.getSnapshot().playback!.receivedAt).toBe(1000);
  appleTVStore.setPlayback({ ...movie, elapsedTime: 608 });
  expect(appleTVStore.getSnapshot().playback!.receivedAt).toBe(9000);
});

test('a Cast speaker only offers what the app playing on it can do', async () => {
  const offer = (extra: object) => appleTVStore.setCapabilities({ play: true, pause: true, nextTrack: false, previousTrack: false, volume: true, skipForward: false, skipBackward: false, ...extra });
  connect(device('cast', { model: 'Nest Audio' }));
  offer({});
  await render();
  expect(controls('Next')[0].props.disabled).toBe(true);
  expect(controls('Play')[0].props.disabled).toBeFalsy();
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Volume' }).length).toBeGreaterThan(0);
  await act(async () => { offer({ nextTrack: true, volume: false }); });
  await press('Next');
  expect(NativeAppleTV.pressButton).toHaveBeenCalledWith('NEXT');
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Volume' })).toHaveLength(0);
  expect(controls('Mute')).toHaveLength(0);
});
