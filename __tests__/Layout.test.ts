import { computeLayout } from '../src/adaptive/geometry';
import { FLAT_FOLD_STATE, type FoldState } from '../src/adaptive/types';
import { placeDial } from '../src/remote/dial';
import { clock, positionAt } from '../src/remote/position';
import { clampTicks, turn } from '../src/remote/SpinRing';

const insets = { left: 0, top: 24, right: 0, bottom: 20 };
const upright = (posture: FoldState['posture']): FoldState => ({
  ...FLAT_FOLD_STATE, posture, orientation: 'vertical', bounds: { left: 415, top: 0, right: 425, bottom: 870 },
});

test('a phone has one area inside the system bars', () => {
  expect(computeLayout({ width: 412, height: 915 }, insets, FLAT_FOLD_STATE, 'right')).toEqual({
    kind: 'single', main: { x: 0, y: 24, width: 412, height: 871 }, side: null, row: false, mirrored: false,
  });
});

test('unfolded, neither half touches the hinge, and the setting swaps them', () => {
  const right = computeLayout({ width: 840, height: 870 }, insets, upright('flat'), 'right');
  expect(right.kind).toBe('book');
  expect(right.side).toMatchObject({ x: 0, width: 415 });
  expect(right.main).toMatchObject({ x: 425, width: 415 });
  const left = computeLayout({ width: 840, height: 870 }, insets, upright('flat'), 'left');
  expect(left.main).toEqual(right.side);
  expect(left.side).toEqual(right.main);
  expect(left.mirrored).toBe(true);
});

test('half open, the remote lies on the lower half with its buttons beside the pad', () => {
  const fold: FoldState = { ...FLAT_FOLD_STATE, posture: 'half_opened', orientation: 'horizontal', bounds: { left: 0, top: 430, right: 840, bottom: 440 } };
  const layout = computeLayout({ width: 840, height: 870 }, insets, fold, 'left');
  expect(layout).toMatchObject({ kind: 'table', row: true, mirrored: true });
  expect(layout.side).toEqual({ x: 0, y: 24, width: 840, height: 406 });
  expect(layout.main).toEqual({ x: 0, y: 440, width: 840, height: 410 });
});

test('a phone on its side puts the buttons beside the pad', () => {
  expect(computeLayout({ width: 915, height: 412 }, insets, FLAT_FOLD_STATE, 'right')).toMatchObject({ kind: 'short', side: null, row: true });
});

test('the dial never covers the controls around it', () => {
  for (const [width, height] of [[380, 627], [328, 380], [300, 300], [408, 410], [500, 330]]) {
    for (const extra of [true, false]) {
      const { radius, centre } = placeDial({ width, height, corners: extra, handle: extra, pills: extra });
      if (radius <= 80) continue;
      const away = (x: number, y: number) => Math.hypot(width / 2 - x, centre - y);
      expect(centre - radius).toBeGreaterThanOrEqual(0);
      expect(centre + radius).toBeLessThanOrEqual(height);
      expect(away(width - 64, 64)).toBeGreaterThanOrEqual(radius);
      if (extra) expect(away(86, height - 70)).toBeGreaterThanOrEqual(radius);
      if (extra) expect(centre + radius).toBeLessThanOrEqual(height - 68);
    }
  }
  expect(placeDial({ width: 380, height: 627, corners: true, handle: true, pills: true }).radius).toBe(142);
});

test('the position runs on while playing and stops at the end', () => {
  const playback = { title: null, artist: null, album: null, appName: null, playbackState: 'playing' as const, duration: 100, elapsedTime: 90, receivedAt: 1000 };
  expect(positionAt(playback, 6000)).toBe(95);
  expect(positionAt(playback, 60_000)).toBe(100);
  expect(positionAt({ ...playback, playbackState: 'paused' }, 6000)).toBe(90);
  expect(positionAt({ ...playback, elapsedTime: null }, 6000)).toBeNull();
  expect(clock(3725)).toBe('1:02:05');
  expect(clock(65.9)).toBe('1:05');
});

test('a spin crosses the left edge smoothly and stays within the video', () => {
  expect(turn(170, -170)).toBe(20);
  expect(turn(-170, 170)).toBe(-20);
  expect(clampTicks(-50, 65, 600)).toBe(-7);
  expect(clampTicks(99, 565, 600)).toBe(3);
  expect(clampTicks(4, 65, 600)).toBe(4);
});
