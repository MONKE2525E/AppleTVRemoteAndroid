import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { runOnJS } from 'react-native-worklets';
import { Icon } from '../ui/Icon';
import { SHEET_COMMIT, SHEET_FLICK } from '../ui/motion';
import { settleSheet, type SheetMotion } from '../ui/Sheet';

interface PullHandleProps {
  motion: SheetMotion;
  /** The finger took hold of the sheet, so its contents can start loading. */
  onPull: () => void;
  onSettle: (open: boolean) => void;
}

/** The chevron at the bottom of the pad. Tap it, or pull the apps up with it. */
export function PullHandle({ motion, onPull, onSettle }: PullHandleProps) {
  const { progress, height } = motion;
  const pulling = useSharedValue(false);

  const settle = (open: boolean, velocity: number) => {
    'worklet';
    settleSheet(motion, open, velocity);
    runOnJS(onSettle)(open);
  };
  const pull = Gesture.Pan()
    .activeOffsetY(-6)
    .failOffsetY(12)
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
  const open = () => {
    onPull();
    onSettle(true);
  };
  const tap = Gesture.Tap().onEnd((_event, success) => {
    'worklet';
    if (success) runOnJS(open)();
  });

  const style = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4], [1, 0], 'clamp'),
    transform: [{ translateY: interpolate(progress.value, [0, 0.4], [0, -10], 'clamp') }],
  }));

  return (
    <GestureDetector gesture={Gesture.Exclusive(pull, tap)}>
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
