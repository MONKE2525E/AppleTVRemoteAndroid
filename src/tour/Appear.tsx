import { useLayoutEffect, type ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

/**
 * Fades its children in, and again whenever `id` changes. The views stay: adding or removing some while the
 * mascot moves, with a new `key` or `exiting`, made Android lose other changes from the same update.
 */
export function Appear({ id, grow = false, style, children }: { id: string; grow?: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const shown = useSharedValue(0);
  useLayoutEffect(() => {
    shown.value = 0;
    shown.value = withTiming(1, { duration: 240, easing: Easing.bezier(0.23, 1, 0.32, 1) });
  }, [id, shown]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ scale: grow ? 0.88 + shown.value * 0.12 : 1 }] }));
  return <Animated.View style={[style, fade]}>{children}</Animated.View>;
}
