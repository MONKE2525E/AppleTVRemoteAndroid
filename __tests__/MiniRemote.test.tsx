import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { NativeEventEmitter, PermissionsAndroid, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { appleTVStore } from '../src/appletv/store';
import type { AppleTVDeviceInfo } from '../src/appletv/types';
import { deleteGroup, mixAfter, saveGroup, toGroupSpeaker, whyAlone } from '../src/speakers/groups';
import NativePhoneAudio from '../src/specs/NativePhoneAudio';
import { pullStep } from '../src/ui/Sheet';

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
jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
// Loaded after the spy, because it subscribes at once.
const { SpeakerPicker } = require('../src/speakers/PhoneAudioPanel') as typeof import('../src/speakers/PhoneAudioPanel');

const native = NativePhoneAudio as unknown as Record<string, jest.Mock>;
const cast = (id: string, name: string, over: Partial<AppleTVDeviceInfo> = {}): AppleTVDeviceInfo =>
  ({ id, name, address: `10.0.0.${id.length}`, port: 8009, model: 'Nest Audio', identifier: id, kind: 'cast', ...over });
const kitchen = cast('k', 'Kitchen');
const office = cast('of', 'Office');
const downstairs = cast('dwn', 'Downstairs', { model: 'Google Cast Group' });
const homePod: AppleTVDeviceInfo = { ...cast('hpod', 'Shelf'), kind: 'homepod', model: 'AudioAccessory5,1', port: 7000 };
const everything = [kitchen, office, downstairs, homePod];

const playing = (speakers: string[], over: object = {}) => ({
  id: speakers[0], name: 'Kitchen', system: 'cast' as const, volume: 0.4, onPhone: false, sound: 'playing' as const,
  speakers: speakers.map(id => ({ id, volume: 0.5, state: 'playing' as const })), ...over,
});

const METRICS = { frame: { x: 0, y: 0, width: 412, height: 915 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });

describe('changing where the sound goes from the mini remote', () => {
  let tree: ReactTestRenderer;
  beforeEach(async () => {
    jest.clearAllMocks();
    act(() => { tree = create(<SafeAreaProvider initialMetrics={METRICS}><SpeakerPicker mini /></SafeAreaProvider>); });
    act(() => appleTVStore.setDiscovered([], everything));
    await flush();
  });
  afterEach(() => {
    act(() => mockHandlers.phoneAudioChanged({ state: null }));
    act(() => tree.unmount());
  });

  const text = () => JSON.stringify(tree.toJSON());
  const button = (label: string) => tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
  const press = async (label: string) => { act(() => button(label).props.onPress()); await flush(); };
  const send = (state: object) => act(() => mockHandlers.phoneAudioChanged({ state }));

  test('adds a speaker to what is playing, and keeps the levels', async () => {
    send(playing(['k']));
    await press('Also play on Office');
    expect(native.start).toHaveBeenCalledWith(expect.objectContaining({
      id: 'k', name: 'Kitchen + 1', volume: 0.4,
      speakers: [expect.objectContaining({ id: 'k', volume: 0.5 }), expect.objectContaining({ id: 'of', volume: 1 })],
    }));
  });

  test('takes a speaker out, but not the last one', async () => {
    send(playing(['k', 'of']));
    await press('Stop playing on Kitchen');
    expect(native.start).toHaveBeenCalledWith(expect.objectContaining({ id: 'of', name: 'Office', speakers: [expect.objectContaining({ id: 'of' })] }));
    send(playing(['k']));
    expect(button('Stop playing on Kitchen')).toBeUndefined();
  });

  test('never offers to mix systems, but still moves the sound to the other one', async () => {
    send(playing(['k']));
    expect(button('Also play on Shelf')).toBeUndefined();
    expect(text()).toContain("These can't play together with Google Cast");
    await press('Shelf, HomePod mini');
    expect(native.start).toHaveBeenCalledWith(expect.objectContaining({ id: 'hpod', system: 'airplay', speakers: [expect.objectContaining({ id: 'hpod' })] }));
  });

  test('says why something only plays alone', () => {
    send(playing(['k']));
    expect(button('Also play on Downstairs')).toBeUndefined();
    expect(text()).toContain('Only plays alone, because it was made in Google Home');
    // And nothing can join it.
    send(playing(['dwn']));
    expect(button('Also play on Office')).toBeUndefined();
  });
});

describe('the speakers after a change', () => {
  test('an Apple TV with HomePods only plays alone', () => {
    const tv: AppleTVDeviceInfo = { ...cast('tv', 'Den'), kind: 'apple_tv', model: 'AppleTV14,1' };
    expect(whyAlone(tv, [tv, homePod])).toBeNull();
    expect(whyAlone(tv, [tv, { ...homePod, playsThrough: 'Den' }])).toContain('HomePods');
  });

  test('waits until every speaker has an address', () => {
    expect(mixAfter(playing(['k', 'gone']), office, everything)).toBeNull();
  });

  test('a saved group keeps its name and its speakers', async () => {
    const group = { id: 'group:1', name: 'Work', system: 'cast' as const, volume: 0.4, speakers: [toGroupSpeaker(kitchen, 0.5)] };
    await act(() => saveGroup(group));
    const state = playing(['k'], { id: 'group:1', name: 'Work' });
    // Its saved address does while the network is still being searched.
    expect(mixAfter(state, office, [])).toMatchObject({ id: 'group:1', name: 'Work + 1', speakers: [{ id: 'k' }, { id: 'of' }] });
    await act(() => deleteGroup('group:1'));
  });
});

describe('pulling the sheet up', () => {
  test('goes to the remote first, and to the app when pulled further or flicked hard', () => {
    expect(pullStep(20, 0, 2)).toBe(-1);
    expect(pullStep(80, -100, 2)).toBe(0);
    expect(pullStep(30, -900, 2)).toBe(0);
    expect(pullStep(220, 0, 2)).toBe(1);
    expect(pullStep(60, -2600, 2)).toBe(1);
  });

  test('changes nothing when the finger comes back down, or when there is nowhere to go', () => {
    expect(pullStep(220, 900, 2)).toBe(-1);
    expect(pullStep(300, -3000, 0)).toBe(-1);
    expect(pullStep(80, 0, 1)).toBe(0);
  });
});
