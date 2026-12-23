import type { ReactNode } from 'react';
import { StyleSheet, type AccessibilityProps, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { runOnJS } from 'react-native-worklets';
import { triggerHaptic, type HapticStyle } from '../haptics/haptics';
import { useColors, type Colors } from '../theme/theme';
import { PRESS_IN, PRESS_OUT } from './motion';
import { ANY_DISTANCE, ANY_DURATION, LONG_PRESS_MS } from './touch';

interface PressProps extends Pick<AccessibilityProps, 'accessibilityHint' | 'accessibilityLiveRegion'> {
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  haptic?: HapticStyle | false;
  /** Outer layout, background and border radius. */
  style?: StyleProp<ViewStyle>;
  /** Corner radius at rest and while held. Material buttons square off when pressed. */
  radius?: number;
  pressedRadius?: number;
  /** Colour of the pressed tint, normally the content colour. */
  tint?: keyof Colors;
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'radio' | 'switch' | 'checkbox' | 'link';
  selected?: boolean;
  checked?: boolean;
  testID?: string;
}

/** Every tappable control: a pressed tint and a shape change on the UI thread, plus haptics and accessibility. */
export function Press({
  onPress, onLongPress, disabled = false, haptic = 'light', style, radius, pressedRadius, tint = 'onSurface', children,
  accessibilityLabel, accessibilityHint, accessibilityLiveRegion, accessibilityRole = 'button', selected, checked, testID,
}: PressProps) {
  const colors = useColors();
  const pressed = useSharedValue(0);

  const activate = () => {
    if (disabled || !onPress) return;
    if (haptic) triggerHaptic(haptic);
    onPress();
  };
  const activateLong = () => {
    // Felt while the finger is still down, so it has to stand out from a tap.
    if (haptic) triggerHaptic('heavy');
    onLongPress?.();
  };

  const tap = Gesture.Tap()
    .maxDuration(ANY_DURATION)
    .enabled(!disabled)
    .onBegin(() => {
      'worklet';
      pressed.value = withTiming(1, PRESS_IN);
    })
    .onStart(() => {
      'worklet';
      runOnJS(activate)();
    })
    .onFinalize(() => {
      'worklet';
      pressed.value = withSpring(0, PRESS_OUT);
    });
  const longPress = Gesture.LongPress()
    .enabled(!disabled && !!onLongPress)
    // A finger that shifts while holding still counts. Leaving the button cancels.
    .maxDistance(ANY_DISTANCE)
    .minDuration(LONG_PRESS_MS)
    .onStart(() => {
      'worklet';
      runOnJS(activateLong)();
    });

  const shape = useAnimatedStyle(() =>
    radius === undefined || pressedRadius === undefined
      ? {}
      : { borderRadius: Math.max(0, interpolate(pressed.value, [0, 1], [radius, pressedRadius])) },
  );
  const tintStyle = useAnimatedStyle(() => ({ opacity: interpolate(pressed.value, [0, 1], [0, 0.12], 'clamp') }));

  return (
    <GestureDetector gesture={onLongPress ? Gesture.Exclusive(longPress, tap) : tap}>
      <Animated.View
        accessible
        testID={testID}
        accessibilityRole={accessibilityRole}
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityLiveRegion={accessibilityLiveRegion}
        accessibilityState={{ disabled, ...(selected === undefined ? {} : { selected }), ...(checked === undefined ? {} : { checked }) }}
        accessibilityActions={[{ name: 'activate' }, ...(onLongPress ? [{ name: 'longpress' }] : [])]}
        onAccessibilityAction={event => {
          if (event.nativeEvent.actionName === 'activate') activate();
          else if (event.nativeEvent.actionName === 'longpress' && !disabled) activateLong();
        }}
        onAccessibilityTap={activate}
        style={[styles.base, radius === undefined ? null : { borderRadius: radius }, style, shape]}
      >
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors[tint] }, tintStyle]} />
        {children}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
