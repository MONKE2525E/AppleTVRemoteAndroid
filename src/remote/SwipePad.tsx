import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { runOnJS } from 'react-native-worklets';
import { appleTV } from '../appletv/client';
import type { RemoteButton } from '../appletv/types';
import { useStyles, type Colors } from '../theme/theme';
import { ANY_DURATION } from '../ui/touch';

const SWIPE_MIN = 24;
const DOT = 96;

const DIRECTIONS: Record<string, RemoteButton> = { up: 'UP', down: 'DOWN', left: 'LEFT', right: 'RIGHT' };
const ACTIONS = [
  { name: 'activate', label: 'Select' },
  { name: 'up', label: 'Up' },
  { name: 'down', label: 'Down' },
  { name: 'left', label: 'Left' },
  { name: 'right', label: 'Right' },
];

/**
 * Tap to select, swipe for one arrow. A dot shows where the finger is.
 * A swipe waits for `pull` to give up first, so opening the apps never also sends an arrow.
 */
export function SwipePad({ pull }: { pull?: ReturnType<typeof Gesture.Pan> }) {
  const styles = useStyles(makeStyles);
  const touch = useSharedValue(0);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const sent = useSharedValue(false);

  const press = useCallback((name: RemoteButton) => { appleTV.pressButton(name); }, []);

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

  const pan = Gesture.Pan()
    .maxPointers(1)
    .minDistance(SWIPE_MIN)
    .onBegin(() => {
      'worklet';
      sent.value = false;
    })
    .onUpdate(event => {
      'worklet';
      x.value = event.x;
      y.value = event.y;
      const ax = Math.abs(event.translationX);
      const ay = Math.abs(event.translationY);
      if (sent.value || Math.max(ax, ay) < SWIPE_MIN) return;
      sent.value = true;
      touch.value = withTiming(1, { duration: 80 });
      runOnJS(press)(ax > ay ? (event.translationX > 0 ? 'RIGHT' : 'LEFT') : event.translationY > 0 ? 'DOWN' : 'UP');
    })
    .onFinalize(() => {
      'worklet';
      touch.value = withTiming(0, { duration: 300 });
      sent.value = false;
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
    <GestureDetector gesture={Gesture.Exclusive(pan, tap)}>
      <View
        accessible
        accessibilityLabel="Touchpad"
        accessibilityRole="button"
        accessibilityHint="Double tap to select. Use actions to move."
        accessibilityActions={ACTIONS}
        onAccessibilityTap={() => press('SELECT')}
        onAccessibilityAction={event => {
          const { actionName } = event.nativeEvent;
          if (actionName === 'activate') press('SELECT');
          else if (DIRECTIONS[actionName]) press(DIRECTIONS[actionName]);
        }}
        style={StyleSheet.absoluteFill}
      >
        <Animated.View pointerEvents="none" style={[styles.dot, dot]} />
      </View>
    </GestureDetector>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  dot: { position: 'absolute', left: 0, top: 0, width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: c.primary },
});
