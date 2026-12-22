import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { appleTVStore } from '../src/appletv/store';
import type { AppleTVDeviceInfo } from '../src/appletv/types';
import NativePhoneAudio from '../src/specs/NativePhoneAudio';
import { GroupPanel, setEditing } from '../src/speakers/GroupPanel';
import { canJoin, deleteGroup, mixOf, onlyPlaysAlone, rememberVolumes, saveGroup, toGroupSpeaker, useGroups, type SpeakerGroup } from '../src/speakers/groups';
import { speakersOf } from '../src/speakers/receivers';

jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));

const device = (over: Partial<AppleTVDeviceInfo>): AppleTVDeviceInfo =>
  ({ id: 'a', name: 'Kitchen', address: '10.0.0.2', port: 7000, model: null, identifier: null, kind: 'airplay', ...over });
const kitchen = device({});
const shelf = device({ id: 'b', name: 'Bookshelf', address: '10.0.0.3' });
const denAirPlay = device({ id: 'den-a', name: 'Den TV', address: '10.0.0.4' });
const denCast = device({ id: 'den-c', name: 'Den TV', address: '10.0.0.4', port: 8009, kind: 'cast', hasScreen: true });
const nest = device({ id: 'nest', name: 'Hall', address: '10.0.0.5', port: 8009, kind: 'cast' });
const homeGroup = device({ id: 'all', name: 'Everywhere', address: '10.0.0.5', port: 32000, kind: 'cast', model: 'Google Cast Group' });

const group = (over: Partial<SpeakerGroup> = {}): SpeakerGroup =>
  ({ id: 'g', name: 'Downstairs', system: 'airplay', volume: 0.4, speakers: [toGroupSpeaker(kitchen), toGroupSpeaker(shelf, 0.5)], ...over });

const METRICS = { frame: { x: 0, y: 0, width: 412, height: 915 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });

describe('groups', () => {
  test('never mix systems, and leave out groups made in Google Home', () => {
    expect(canJoin(kitchen, 'airplay')).toBe(true);
    expect(canJoin(kitchen, 'cast')).toBe(false);
    expect(canJoin(nest, 'airplay')).toBe(false);
    expect(canJoin(homeGroup, 'cast')).toBe(false);
    // Even if a saved one were damaged.
    expect(mixOf(group({ speakers: [toGroupSpeaker(kitchen), toGroupSpeaker(nest)] }), []).speakers.map(speaker => speaker.id)).toEqual(['a']);
  });

  test('go to where each speaker is now, and keep its volume', () => {
    const { speakers, volume } = mixOf(group(), [device({ address: '10.0.0.99' })]);
    expect(volume).toBe(0.4);
    expect(speakers).toEqual([
      expect.objectContaining({ id: 'a', address: '10.0.0.99', volume: 1 }),
      expect.objectContaining({ id: 'b', address: '10.0.0.3', volume: 0.5 }),
    ]);
  });

  test("don't take a paired remote for permission to play sound", () => {
    const tv = device({ id: 'tv', kind: 'apple_tv', paired: true });
    expect(speakersOf('airplay', [], [tv])[0].paired).toBeUndefined();
    expect(speakersOf('airplay', [{ ...tv, paired: false }], [tv])[0].paired).toBe(false);
  });

  test('list a speaker once when it is both found and saved', () => {
    expect(speakersOf('airplay', [kitchen], [kitchen, shelf, shelf]).map(speaker => speaker.id)).toEqual(['b', 'a']);
  });
});

describe('the group editor', () => {
  let tree: ReactTestRenderer;
  let saved: readonly SpeakerGroup[] = [];
  function Saved() { saved = useGroups(); return null; }

  const open = async (editing: SpeakerGroup | null) => {
    setEditing(editing);
    act(() => { tree = create(<SafeAreaProvider initialMetrics={METRICS}><GroupPanel onBack={() => {}} /><Saved /></SafeAreaProvider>); });
    act(() => appleTVStore.setDiscovered([], [kitchen, shelf, denAirPlay, denCast, nest, homeGroup]));
    await flush();
  };
  const text = () => JSON.stringify(tree.toJSON());
  const control = (label: string) => tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
  const press = async (label: string) => { act(() => control(label).props.onPress()); await flush(); };
  const name = (value: string) => act(() => tree.root.find(node => node.props.accessibilityLabel === 'Group name' && node.props.onChangeText).props.onChangeText(value));

  beforeEach(() => { jest.clearAllMocks(); });
  afterEach(async () => {
    act(() => tree.unmount());
    for (const old of saved) await deleteGroup(old.id);
  });

  test('shows one system at a time and says when a TV is in both', async () => {
    await open(null);
    expect(control('Den TV, AirPlay speaker, also in Google Cast')).toBeDefined();
    expect(text()).not.toContain('Hall');
    await press('Google Cast');
    expect(control('Den TV, Cast TV, also in AirPlay')).toBeDefined();
    expect(text()).not.toContain('Kitchen, AirPlay');
    expect(text()).not.toContain('Everywhere');
  });

  test('saves only the system that is shown', async () => {
    await open(null);
    name(' Downstairs ');
    await press('Kitchen, AirPlay speaker');
    await press('Google Cast');
    await press('Hall, Cast speaker');
    // One speaker isn't a group.
    expect(control('Save').props.disabled).toBe(true);
    await press('Den TV, Cast TV, also in AirPlay');
    await press('Save');
    expect(saved).toEqual([expect.objectContaining({ name: 'Downstairs', system: 'cast' })]);
    expect(saved[0].speakers.map(speaker => speaker.id)).toEqual(['den-c', 'nest']);
    // It wasn't playing, so nothing starts.
    expect(NativePhoneAudio.start).not.toHaveBeenCalled();
  });

  test("won't take an Apple TV that only plays alone, and says why", async () => {
    const tv = device({ id: 'tv', name: 'Lounge', address: '10.0.0.6', kind: 'apple_tv', airplayPort: 7000 });
    const pod = device({ id: 'pod', name: 'Lounge left', address: '10.0.0.7', kind: 'homepod', playsThrough: 'Lounge' });
    await open(null);
    act(() => appleTVStore.setDiscovered([], [kitchen, tv, pod]));
    await flush();
    const row = control('Lounge, Only plays alone, because HomePods are its speakers');
    expect(row.props.disabled).toBe(true);
    expect(control('Lounge left, Plays through Lounge. Choose that instead').props.disabled).toBe(true);
    expect(control('Kitchen, AirPlay speaker').props.disabled).toBeFalsy();
  });

  test('keeps the volumes when a speaker is added', async () => {
    await saveGroup(group());
    await open(group());
    await press('Den TV, AirPlay speaker, also in Google Cast');
    await press('Save');
    expect(saved[0]).toMatchObject({ id: 'g', volume: 0.4 });
    expect(saved[0].speakers.map(speaker => [speaker.id, speaker.volume])).toEqual([['b', 0.5], ['den-a', 1], ['a', 1]]);
  });

  test('remembers volumes changed while playing', async () => {
    await saveGroup(group());
    await open(null);
    act(() => { expect(rememberVolumes('g', 0.6, [{ id: 'a', volume: 0.2 }])).toBe(true); });
    expect(rememberVolumes('a', 0.6, [])).toBe(false);
    expect(saved[0].volume).toBe(0.6);
    expect(saved[0].speakers.map(speaker => speaker.volume)).toEqual([0.2, 0.5]);
  });
});

test('an Apple TV with HomePods as its speakers only plays alone', () => {
  const tv: AppleTVDeviceInfo = { id: 'den', name: 'Den', address: '192.0.2.7', port: 49152, model: 'AppleTV14,1', identifier: 'den', kind: 'apple_tv', airplayPort: 7000, airPlay2: true };
  const pod: AppleTVDeviceInfo = { id: 'pod', name: 'Den left', address: '192.0.2.8', port: 7000, model: 'AudioAccessory5,1', identifier: 'pod', kind: 'homepod', airPlay2: true };
  const other: AppleTVDeviceInfo = { ...pod, id: 'other', name: 'Hall', address: '192.0.2.9' };
  const group = (...speakers: AppleTVDeviceInfo[]): SpeakerGroup => ({ id: 'g', name: 'G', system: 'airplay', volume: 0.5, speakers: speakers.map(device => toGroupSpeaker(device)) });
  const through = [tv, { ...pod, playsThrough: 'Den' }, other];

  expect(onlyPlaysAlone(tv, [tv, pod, other])).toBe(false);
  expect(onlyPlaysAlone(tv, through)).toBe(true);
  expect(onlyPlaysAlone(other, through)).toBe(false);
  // A group saved before the HomePods became its speakers plays without the TV.
  expect(mixOf(group(tv, other), through).speakers.map(({ id }) => id)).toEqual(['other']);
  expect(mixOf(group(tv, other), [tv, pod, other]).speakers.map(({ id, appleTv }) => [id, appleTv])).toEqual([['den', true], ['other', false]]);
  expect(mixOf(group(tv, pod), through).speakers.map(({ id }) => id)).toEqual(['den']);
});
