import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { runOnJS } from 'react-native-worklets';
import { appleTV } from '../appletv/client';
import type { RemoteButton } from '../appletv/types';
import { triggerHaptic } from '../haptics/haptics';
import { useStyles, type Colors } from '../theme/theme';
import { ANY_DURATION, LONG_PRESS_MS } from '../ui/touch';

export const SWIPE_MIN = 24;
/** How much farther a swipe goes for each arrow after the first. Lower is more sensitive. */
export const SWIPE_STEP = 110;
/** Arrows after the first that a slow TV hasn't got to by then are dropped, so it doesn't go on after the finger lifts. */
const STEP_EXPIRES_MS = 500;
const DOT = 96;

const DIRECTIONS: Record<string, RemoteButton> = { up: 'UP', down: 'DOWN', left: 'LEFT', right: 'RIGHT' };
const ACTIONS = [
  { name: 'activate', label: 'Select' },
  { name: 'longpress', label: 'Hold select' },
  { name: 'up', label: 'Up' },
  { name: 'down', label: 'Down' },
  { name: 'left', label: 'Left' },
  { name: 'right', label: 'Right' },
];

/** Takes the presses instead of the TV, for the tour. */
export interface Practice {
  /** `again` is an arrow after the first of the same touch, or one from a screen reader, which has no swipes to lengthen. */
  press: (button: RemoteButton, again: boolean) => void;
  hold: () => void;
  /** Kept up to date with the finger. */
  finger: { touch: SharedValue<number>; x: SharedValue<number>; y: SharedValue<number> };
}

/**
 * Tap to select, hold for a long select, swipe for an arrow, and swipe farther for more of the same. A dot shows where the finger is.
 * A swipe waits for `pull` to give up first, so opening the apps never also sends an arrow.
 */
export function SwipePad({ pull, practice, color }: { pull?: ReturnType<typeof Gesture.Pan>; practice?: Practice; color?: string }) {
  const styles = useStyles(makeStyles);
  const ownTouch = useSharedValue(0);
  const ownX = useSharedValue(0);
  const ownY = useSharedValue(0);
  const { touch, x, y } = practice?.finger ?? { touch: ownTouch, x: ownX, y: ownY };
  const fromX = useSharedValue(0);
  const fromY = useSharedValue(0);
  const sideways = useSharedValue(false);

  const press = useCallback((name: RemoteButton, again = false) => {
    if (practice) practice.press(name, again);
    else appleTV.pressButton(name);
  }, [practice]);

  const sending = useRef<Promise<unknown>>(Promise.resolve());
  const swipe = useCallback((name: RemoteButton) => {
    if (practice) practice.press(name, false);
    else sending.current = appleTV.pressButton(name);
  }, [practice]);
  /** Counts touches, so arrows still waiting from an earlier one can't follow what a newer one sends. */
  const touches = useRef(0);
  const newTouch = useCallback(() => { touches.current++; }, []);
  useEffect(() => newTouch, [newTouch]);
  const step = useCallback((name: RemoteButton) => {
    if (practice) {
      practice.press(name, true);
      return;
    }
    const expires = Date.now() + STEP_EXPIRES_MS;
    const mine = touches.current;
    sending.current = sending.current.then(() =>
      (touches.current === mine && Date.now() < expires ? appleTV.pressButton(name) : undefined));
  }, [practice]);

  const hold = useCallback(() => {
    triggerHaptic('heavy');
    if (practice) practice.hold();
    else appleTV.holdButton('SELECT');
  }, [practice]);

  const tap = Gesture.Tap()
    .maxDuration(ANY_DURATION)
    // Up to where a swipe takes over, so no movement falls between the two.
    .maxDistance(SWIPE_MIN)
    .onBegin(event => {
      'worklet';
      x.value = event.x;
      y.value = event.y;
      touch.value = withTiming(1, { duration: 80 });
    })
    .onFinalize(() => {
      'worklet';
      touch.value = withTiming(0, { duration: 300 });
    })
    .onEnd((_event, success) => {
      'worklet';
      if (success) runOnJS(press)('SELECT');
    });

  // Fires with the finger still down. From then on this touch is spent: drifting is no swipe, and lifting is no tap.
  const longPress = Gesture.LongPress()
    .minDuration(LONG_PRESS_MS)
    // A finger that has moved this far is swiping, even while the swipe still waits for `pull`.
    .maxDistance(SWIPE_MIN)
    .onStart(() => {
      'worklet';
      runOnJS(hold)();
    });

  const pan = Gesture.Pan()
    .maxPointers(1)
    .minDistance(SWIPE_MIN)
    .onBegin(event => {
      'worklet';
      runOnJS(newTouch)();
      fromX.value = event.x;
      fromY.value = event.y;
    })
    // Starting means the finger has gone far enough, so the arrow goes now. The library's own
    // translation restarts here, so the direction is measured from where the finger went down.
    .onStart(event => {
      'worklet';
      x.value = event.x;
      y.value = event.y;
      touch.value = withTiming(1, { duration: 80 });
      const dx = event.x - fromX.value;
      const dy = event.y - fromY.value;
      sideways.value = Math.abs(dx) > Math.abs(dy);
      runOnJS(swipe)(sideways.value ? (dx > 0 ? 'RIGHT' : 'LEFT') : dy > 0 ? 'DOWN' : 'UP');
      // Later arrows count from where this one was due, not from wherever the first touch event past it happened to be.
      fromX.value += Math.sign(dx) * SWIPE_MIN;
      fromY.value += Math.sign(dy) * SWIPE_MIN;
    })
    // Keeps to the first arrow's axis, so a thumb's arc doesn't turn a corner. Going back the same way steps back.
    .onUpdate(event => {
      'worklet';
      x.value = event.x;
      y.value = event.y;
      const from = sideways.value ? fromX : fromY;
      const moved = (sideways.value ? event.x : event.y) - from.value;
      const steps = Math.trunc(moved / SWIPE_STEP);
      if (steps === 0) return;
      from.value += steps * SWIPE_STEP;
      const button = sideways.value ? (steps > 0 ? 'RIGHT' : 'LEFT') : steps > 0 ? 'DOWN' : 'UP';
      for (let i = 0; i < Math.abs(steps); i++) runOnJS(step)(button);
    })
    .onFinalize(() => {
      'worklet';
      touch.value = withTiming(0, { duration: 300 });
    });

  if (pull) pan.requireExternalGestureToFail(pull);

  const dot = useAnimatedStyle(() => ({
    opacity: interpolate(touch.value, [0, 1], [0, 0.3]),
    transform: [
      { translateX: x.value - DOT / 2 },
      { translateY: y.value - DOT / 2 },
      { scale: interpolate(touch.value, [0, 1], [0.6, 1]) },
    ],
  }));

  return (
    <GestureDetector gesture={Gesture.Exclusive(Gesture.Race(pan, longPress), tap)}>
      <View
        accessible
        accessibilityLabel="Touchpad"
        accessibilityRole="button"
        accessibilityHint="Double tap to select, or double tap and hold for a long press. Use actions to move."
        accessibilityActions={ACTIONS}
        onAccessibilityTap={() => press('SELECT')}
        onAccessibilityAction={event => {
          const { actionName } = event.nativeEvent;
          if (actionName === 'activate') press('SELECT');
          else if (actionName === 'longpress') hold();
          else if (DIRECTIONS[actionName]) press(DIRECTIONS[actionName], true);
        }}
        style={StyleSheet.absoluteFill}
      >
        <Animated.View pointerEvents="none" style={[styles.dot, color ? { backgroundColor: color } : null, dot]} />
      </View>
    </GestureDetector>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  dot: { position: 'absolute', left: 0, top: 0, width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: c.primary },
});
