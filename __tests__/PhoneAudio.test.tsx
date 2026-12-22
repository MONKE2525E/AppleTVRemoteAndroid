import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { NativeEventEmitter, PermissionsAndroid, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { appleTVStore } from '../src/appletv/store';
import type { AppleTVDeviceInfo } from '../src/appletv/types';
import { deleteGroup, saveGroup, toGroupSpeaker } from '../src/speakers/groups';
import NativeAppleTV from '../src/specs/NativeAppleTV';
import NativePhoneAudio from '../src/specs/NativePhoneAudio';

jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));

const mockHandlers: Record<string, (payload: object) => void> = {};
Platform.OS = 'android';
Object.defineProperty(Platform, 'Version', { value: 35, configurable: true });
jest.spyOn(NativeEventEmitter.prototype, 'addListener').mockImplementation((event, listener) => {
  mockHandlers[event as string] = listener as (payload: object) => void;
  return { remove: () => {} } as never;
});
// Loaded after the spy, because it subscribes at once.
const { PhoneAudioPanel } = require('../src/speakers/PhoneAudioPanel') as typeof import('../src/speakers/PhoneAudioPanel');

const native = NativePhoneAudio as unknown as Record<string, jest.Mock>;
const check = jest.spyOn(PermissionsAndroid, 'check');
const request = jest.spyOn(PermissionsAndroid, 'request');

const device = (over: Partial<AppleTVDeviceInfo>): AppleTVDeviceInfo =>
  ({ id: 'a', name: 'Kitchen', address: '10.0.0.2', port: 7000, model: null, identifier: null, kind: 'airplay', ...over });

const METRICS = { frame: { x: 0, y: 0, width: 412, height: 915 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });

describe('phone audio', () => {
  let tree: ReactTestRenderer;

  beforeEach(async () => {
    jest.clearAllMocks();
    check.mockResolvedValue(true);
    request.mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
    act(() => { tree = create(<SafeAreaProvider initialMetrics={METRICS}><PhoneAudioPanel onBack={() => {}} /></SafeAreaProvider>); });
    act(() => appleTVStore.setDiscovered([], [
      device({}),
      device({ id: 'tv', name: 'Den', kind: 'apple_tv', port: 49152, airplayPort: 7001, paired: true }),
      device({ id: 'locked', name: 'Bedroom', kind: 'apple_tv', paired: false }),
      device({ id: 'cast', name: 'Den', kind: 'cast', port: 8009, hasScreen: true }),
      device({ id: 'roku', name: 'Roku', kind: 'roku' }),
    ]));
    await flush();
  });
  afterEach(() => {
    act(() => {
      mockHandlers.phoneAudioChanged({ state: { id: '', name: '', system: 'cast', volume: 0, onPhone: false, sound: 'quiet', speakers: [] } });
      mockHandlers.phoneAudioChanged({ state: null });
    });
    act(() => tree.unmount());
  });

  const text = () => JSON.stringify(tree.toJSON());
  const button = (label: string) => tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
  const press = async (label: string) => { act(() => button(label).props.onPress()); await flush(); };
  const send = (state: object | null) => act(() => mockHandlers.phoneAudioChanged({ state }));

  test('lists what can take sound under the system it uses', () => {
    const shown = text();
    expect(shown.indexOf('AirPlay"')).toBeLessThan(shown.indexOf('Kitchen'));
    expect(shown).toContain('Google Cast');
    expect(shown).not.toContain('Roku');
  });

  test('sends to the sound port of an Apple TV, quietly the first time', async () => {
    await press('Den, Apple TV');
    expect(native.start).toHaveBeenCalledWith(expect.objectContaining({
      system: 'airplay', volume: 0.3, speakers: [expect.objectContaining({ id: 'tv', port: 7001, volume: 1 })],
    }));
  });

  const enterCode = async () => {
    act(() => tree.root.findByProps({ accessibilityLabel: 'AirPlay pairing code' }).props.onChangeText('1234'));
    await press('Pair');
  };

  test('asks an Apple TV for its code first, then plays', async () => {
    await press('Bedroom, Apple TV, asks for a code first');
    expect(NativeAppleTV.startAirPlayPairing).toHaveBeenCalledWith('locked');
    expect(native.start).not.toHaveBeenCalled();
    await enterCode();
    expect(NativeAppleTV.submitAirPlayPin).toHaveBeenCalledWith('locked', '1234');
    expect(native.start).toHaveBeenCalledWith(expect.objectContaining({ id: 'locked' }));
  });

  test('does not play when the code is refused', async () => {
    jest.mocked(NativeAppleTV.submitAirPlayPin).mockRejectedValueOnce(new Error('Incorrect PIN'));
    await press('Bedroom, Apple TV, asks for a code first');
    await enterCode();
    expect(native.start).not.toHaveBeenCalled();
    expect(button('Try again')).toBeDefined();
  });

  test('takes the code of a TV that refuses while playing, and goes on', async () => {
    send({ id: 'tv', name: 'Den', system: 'airplay', volume: 0.3, onPhone: false, sound: 'quiet', speakers: [{ id: 'tv', volume: 1, state: 'locked' }] });
    expect(text()).toContain("Won't take sound from this phone yet");
    await press('Enter code');
    await enterCode();
    expect(native.retry).toHaveBeenCalledWith('tv');
    expect(native.start).not.toHaveBeenCalled();
  });

  test('explains the prompts before Android shows them', async () => {
    check.mockResolvedValue(false);
    await press('Kitchen, AirPlay speaker');
    expect(native.start).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    await press('Continue');
    expect(request).toHaveBeenCalledWith('android.permission.RECORD_AUDIO');
    expect(native.start).toHaveBeenCalledTimes(1);
  });

  test('says so when the permission is refused', async () => {
    check.mockResolvedValue(false);
    request.mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);
    await press('Kitchen, AirPlay speaker');
    await press('Continue');
    expect(native.start).not.toHaveBeenCalled();
    expect(text()).toContain("Android didn't allow it");
  });

  test('says when the playing app keeps its sound, and why it stopped', () => {
    const playing = { id: 'a', name: 'Kitchen', system: 'airplay', volume: 0.3, onPhone: false, sound: 'blocked', speakers: [{ id: 'a', volume: 1, state: 'playing' }] };
    send(playing);
    expect(text()).toContain("doesn't share its sound");
    send({ ...playing, sound: 'playing' });
    expect(text()).not.toContain("doesn't share its sound");
    send(null);
    act(() => mockHandlers.phoneAudioEnded({ reason: 'taken' }));
    expect(text()).toContain('something else started playing');
  });

  test('sends you to the Apple TV for its home theater speakers', async () => {
    const left = device({ id: 'l', name: 'Left', kind: 'homepod', playsThrough: 'TV' });
    const right = device({ id: 'r', name: 'Right', kind: 'homepod', playsThrough: 'TV' });
    act(() => appleTVStore.setDiscovered([], [device({}), left, right]));
    await act(async () => {
      await saveGroup({ id: 'g1', name: 'Theater', system: 'airplay', volume: 1, speakers: [toGroupSpeaker(left), toGroupSpeaker(right)] });
      await saveGroup({ id: 'g2', name: 'Downstairs', system: 'airplay', volume: 1, speakers: [toGroupSpeaker(left), toGroupSpeaker(device({}))] });
    });
    expect(button('Left, Plays through TV. Choose that instead')).toBeUndefined();
    expect(button('Theater, Plays through TV. Choose that instead').props.disabled).toBe(true);
    // The rest of a group still plays.
    await press('Downstairs, AirPlay: Kitchen');
    expect(native.start).toHaveBeenCalledWith(expect.objectContaining({ id: 'g2', speakers: [expect.objectContaining({ id: 'a' })] }));
    await act(async () => { await deleteGroup('g1'); await deleteGroup('g2'); });
  });

  test('tells a slow speaker from one that is gone', () => {
    const playing = { id: 'a', name: 'Kitchen', system: 'airplay', volume: 0.3, onPhone: false, sound: 'quiet', speakers: [{ id: 'a', volume: 1, state: 'slow' }] };
    send(playing);
    expect(text()).toContain('Too slow to play');
    expect(text()).not.toContain("Can't reach it");
  });

  test('says which speaker of a group has a problem and sets each volume', async () => {
    const speakers = [{ id: 'a', volume: 1, state: 'playing' }, { id: 'tv', volume: 0.5, state: 'lost' }, { id: 'gone', volume: 1, state: 'taken' }];
    send({ id: 'g', name: 'Downstairs', system: 'airplay', volume: 0.3, onPhone: false, sound: 'playing', speakers });
    // One lost speaker doesn't stop the group.
    expect(text()).toContain("Playing your phone's sound");
    expect(text()).toContain("Can't reach it. Trying again");
    const slider = tree.root.find(node => node.props.accessibilityLabel === 'Kitchen volume' && typeof node.props.onAccessibilityAction === 'function');
    act(() => slider.props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
    expect(native.setSpeakerVolume).toHaveBeenCalledWith('a', 0.95);
    expect(native.setVolume).not.toHaveBeenCalled();
    await press('Play on Speaker again');
    expect(native.retry).toHaveBeenCalledWith('gone');
  });
});
