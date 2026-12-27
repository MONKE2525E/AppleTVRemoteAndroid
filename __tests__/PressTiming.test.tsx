import Renderer, { act } from 'react-test-renderer';
import { SwipePad } from '../src/remote/SwipePad';
import { Press } from '../src/ui/Press';

// The native recognisers do the timing, so this checks the limits they are given.
type Config = { requireToFail?: unknown[]; maxDurationMs?: number; minDurationMs?: number; maxDist?: number; minDist?: number };
const mockSeen: Array<{ prepare: () => void; toGestureArray: () => Array<{ handlerName: string; config: Config }> }> = [];
jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ gesture, children }: { gesture: (typeof mockSeen)[number]; children: React.ReactNode }) => {
    mockSeen.push(gesture);
    return children;
  },
}));
jest.mock('../src/analytics/analytics', () => ({ track: jest.fn(), captureCommandError: jest.fn(), isAnalyticsEnabled: () => false }));

const gestures = async (element: React.ReactElement) => {
  mockSeen.length = 0;
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(element); });
  await act(async () => { tree.unmount(); });
  mockSeen[0].prepare();
  const all = mockSeen[0].toGestureArray();
  const find = (name: string) => all.find(g => g.handlerName === name)!.config;
  return { find, names: all.map(g => g.handlerName) };
};

const HELD = 60_000;

test('a button with no long press counts however long it is held', async () => {
  const { find } = await gestures(<Press onPress={() => {}} />);
  expect(find('TapGestureHandler').maxDurationMs).toBeGreaterThan(HELD);
});

test('a long press button has no gap between tap and long press, and allows the finger to shift', async () => {
  const { find, names } = await gestures(<Press onPress={() => {}} onLongPress={() => {}} />);
  // The long press has priority, so the tap only runs when the finger lifted before it.
  expect(names).toEqual(['LongPressGestureHandler', 'TapGestureHandler']);
  expect(find('TapGestureHandler').maxDurationMs).toBeGreaterThan(HELD);
  expect(find('LongPressGestureHandler').minDurationMs).toBe(420);
  expect(find('LongPressGestureHandler').maxDist).toBeGreaterThanOrEqual(100);
});

test('a button that repeats goes down while the finger is still on it, and a quicker tap has no gap', async () => {
  const { find, names } = await gestures(<Press onPress={() => {}} onHold={() => {}} />);
  expect(names).toEqual(['LongPressGestureHandler', 'TapGestureHandler']);
  expect(find('LongPressGestureHandler').minDurationMs).toBeLessThanOrEqual(150);
  expect(find('LongPressGestureHandler').maxDist).toBeGreaterThanOrEqual(100);
  expect(find('TapGestureHandler').maxDurationMs).toBeGreaterThan(HELD);
});

test('a touchpad click can be held, and shifting short of a swipe keeps it', async () => {
  const { find } = await gestures(<SwipePad />);
  expect(find('TapGestureHandler').maxDurationMs).toBeGreaterThan(HELD);
  expect(find('TapGestureHandler').maxDist).toBe(find('PanGestureHandler').minDist);
});

test('holding the touchpad is a long press at once, not a tap on release', async () => {
  const { find } = await gestures(<SwipePad />);
  const hold = find('LongPressGestureHandler');
  expect(hold.minDurationMs).toBe(420);
  // Waiting for the swipe to give up would only fire once the finger lifts.
  expect(hold.requireToFail ?? []).toHaveLength(0);
  // Whatever moves too far to be a hold is a swipe.
  expect(hold.maxDist).toBe(find('PanGestureHandler').minDist);
  // And a tap only counts if neither happened.
  expect(find('TapGestureHandler').requireToFail).toHaveLength(2);
});
