import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { runOnJS } from 'react-native-worklets';
import { Icon } from '../ui/Icon';
import { SHEET_COMMIT, SHEET_FLICK } from '../ui/motion';
import { settleSheet, type SheetMotion } from '../ui/Sheet';
import { ANY_DURATION } from '../ui/touch';

export interface Pull {
  motion: SheetMotion;
  /** The finger took hold of the sheet, so its contents can start loading. */
  onPull: () => void;
  onSettle: (open: boolean) => void;
}

/** How far up from the pad's bottom edge a pull can start. Level with the skip buttons. */
const ZONE = 80;

/**
 * Pulls the apps up from anywhere along the bottom of the pad, so a thumb doesn't have to reach the middle.
 * Taps and sideways swipes that start there still go to the pad and its buttons.
 */
export function usePull({ motion, onPull, onSettle }: Pull, enabled: boolean, padHeight: number) {
  const { progress, height } = motion;
  const pulling = useSharedValue(false);

  const settle = (open: boolean, velocity: number) => {
    'worklet';
    settleSheet(motion, open, velocity);
    runOnJS(onSettle)(open);
  };
  return Gesture.Pan()
    .enabled(enabled)
    .maxPointers(1)
    // A short pad, on a phone lying on its side, keeps most of its height for swipes.
    .hitSlop({ bottom: 0, height: Math.min(ZONE, padHeight / 3) })
    // Far enough that a thumb rolling on a skip button isn't taken for a pull.
    .activeOffsetY(-20)
    .failOffsetY(12)
    // Thumbs swipe in an arc, so allow some drift.
    .failOffsetX([-40, 40])
    .onStart(() => {
      'worklet';
      pulling.value = true;
      runOnJS(onPull)();
    })
    .onUpdate(event => {
      'worklet';
      if (height.value > 0) progress.value = Math.min(1, Math.max(0, -event.translationY / height.value));
    })
    .onEnd((event, success) => {
      'worklet';
      if (!success) return;
      settle(event.velocityY < -SHEET_FLICK || (event.velocityY < SHEET_FLICK && progress.value > SHEET_COMMIT), event.velocityY);
    })
    .onFinalize((_event, success) => {
      'worklet';
      if (!pulling.value) return;
      pulling.value = false;
      if (!success) settle(false, 0);
    });
}

/** The chevron at the bottom of the pad. Shows that the apps are there, and opens them with a tap. */
export function PullHandle({ motion: { progress }, onPull, onSettle }: Pull) {
  const open = () => {
    onPull();
    onSettle(true);
  };
  const tap = Gesture.Tap().maxDuration(ANY_DURATION).onEnd((_event, success) => {
    'worklet';
    if (success) runOnJS(open)();
  });

  const style = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4], [1, 0], 'clamp'),
    transform: [{ translateY: interpolate(progress.value, [0, 0.4], [0, -10], 'clamp') }],
  }));

  return (
    <GestureDetector gesture={tap}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel="Open apps"
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'activate') open(); }}
        onAccessibilityTap={open}
        style={HANDLE}
      >
        <Animated.View style={style}><Icon name="keyboard_arrow_up" size={30} color="onSurfaceVariant" /></Animated.View>
      </View>
    </GestureDetector>
  );
}

const HANDLE = { position: 'absolute', bottom: 12, left: '50%', marginLeft: -36, width: 72, height: 56, alignItems: 'center', justifyContent: 'center' } as const;
