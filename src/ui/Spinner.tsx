import { useEffect } from 'react';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { useColors, type Colors } from '../theme/theme';

export function Spinner({ size = 24, stroke = Math.max(2.5, size / 20), color = 'primary' }: { size?: number; stroke?: number; color?: keyof Colors }) {
  const colors = useColors();
  const turn = useSharedValue(0);
  useEffect(() => {
    turn.value = withRepeat(withTiming(360, { duration: 1200, easing: Easing.linear }), -1);
    return () => cancelAnimation(turn);
  }, [turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  return (
    <Animated.View accessibilityRole="progressbar" style={[{ width: size, height: size }, style]}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={colors[color]} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${length * 0.28} ${length}`} />
      </Svg>
    </Animated.View>
  );
}
