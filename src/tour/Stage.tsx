import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { cancelAnimation, Easing, interpolate, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import art from '../mascot/art';
import { Mascot } from '../mascot/Mascot';
import type { MascotState } from '../mascot/useMascot';
import { SWIPE_MIN, SWIPE_STEP, SwipePad, type Practice } from '../remote/SwipePad';
import { useAppIcon } from '../settings/preferences';
import type { IconName } from '../ui/Icon';
import { MATERIAL_SYMBOLS } from '../ui/materialSymbols';
import { Appear } from './Appear';
import type { LessonId } from './lessons';

interface StageProps {
  mascot: MascotState;
  /** Something for the mascot to look at. */
  badge?: IconName;
  /** Makes the whole stage a touchpad. */
  practice?: Practice;
  /** Shows how a gesture goes, while `hinting`. */
  hint?: LessonId;
  hinting?: boolean;
}

/** Where the mascot stands. It keeps its place while the words around it change. */
export function Stage({ mascot, badge, practice, hint, hinting = false }: StageProps) {
  const name = useAppIcon();
  const { background, accent } = art.colors[name];
  const [size, setSize] = useState({ width: 0, height: 0 });
  const height = Math.min(size.height * 0.74, size.width * 0.86, 320);

  return (
    <View
      style={[styles.stage, { backgroundColor: background }]}
      onLayout={({ nativeEvent: { layout } }) => {
        setSize({ width: layout.width, height: layout.height });
        mascot.padX.value = layout.width / 2;
        // The eye sits above the middle of the body.
        mascot.padY.value = layout.height / 2 - Math.min(layout.height * 0.74, layout.width * 0.86, 320) * 0.2;
      }}
    >
      {height > 0 ? <Mascot mascot={mascot} name={name} height={height} /> : null}
      {badge ? (
        <Appear
          id={badge}
          grow
          style={[styles.badge, { backgroundColor: accent, left: size.width / 2 + height * 0.34, top: size.height / 2 - height * 0.5 }]}
        >
          <Svg width={32} height={32} viewBox="0 -960 960 960"><Path d={MATERIAL_SYMBOLS[badge]} fill="#ffffff" /></Svg>
        </Appear>
      ) : null}
      {hint && size.width ? <Hint id={hint} on={hinting} width={size.width} color={accent} /> : null}
      {practice ? <SwipePad practice={practice} color={accent} /> : null}
    </View>
  );
}

const TIP = 52;
const LENGTH: Record<LessonId, number> = { tap: 1700, swipe: 1900, farther: 2600, hold: 2600 };

/**
 * A fingertip doing the gesture, over and over. With reduced motion it stays hidden, and the words say it all.
 * It fades by itself, for the reason in Appear.tsx.
 */
function Hint({ id, on, width, color }: { id: LessonId; on: boolean; width: number; color: string }) {
  const shown = useSharedValue(0);
  useEffect(() => { shown.value = withTiming(on ? 1 : 0, { duration: on ? 220 : 140 }); }, [on, shown]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  const time = useSharedValue(0);
  useEffect(() => {
    time.value = 0;
    time.value = withRepeat(withTiming(1, { duration: LENGTH[id], easing: Easing.linear }), -1);
    return () => cancelAnimation(time);
  }, [id, time]);

  // Half the way it goes. Never too short to pass its own lesson.
  const reach = id === 'swipe' ? 44 : id === 'farther' ? Math.max((SWIPE_MIN + SWIPE_STEP) / 2 + 8, Math.min(150, width / 2 - TIP)) : 0;
  const lifts = id === 'tap' ? 0.4 : id === 'hold' ? 0.8 : 0.75;
  const tip = useAnimatedStyle(() => {
    const t = time.value;
    const along = Math.min(1, Math.max(0, (t - 0.28) / (lifts - 0.33)));
    const eased = along * along * (3 - 2 * along);
    return {
      opacity: interpolate(t, [0.08, 0.2, lifts, lifts + 0.12], [0, 0.85, 0.85, 0], 'clamp'),
      transform: [
        { translateX: (eased * 2 - 1) * reach },
        { scale: interpolate(t, [0.08, 0.24, lifts, lifts + 0.12], [1.35, 1, 1, 1.35], 'clamp') },
      ],
    };
  });
  const ring = useAnimatedStyle(() => ({
    opacity: id === 'hold' ? interpolate(time.value, [0.24, 0.3, 0.7, 0.8], [0, 0.7, 0.7, 0], 'clamp') : 0,
    transform: [{ scale: interpolate(time.value, [0.24, 0.7], [1, 1.7], 'clamp') }],
  }));
  return (
    <Animated.View pointerEvents="none" style={[styles.hint, fade]}>
      <Animated.View style={[styles.tip, styles.ring, ring]} />
      <Animated.View style={[styles.tip, styles.finger, { borderColor: color }, tip]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, borderRadius: 36, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  // Below the mascot: on it, the finger would seem to press one of the buttons in its smile.
  hint: { position: 'absolute', left: 0, right: 0, bottom: '12%', height: TIP, alignItems: 'center' },
  tip: { position: 'absolute', width: TIP, height: TIP, borderRadius: TIP / 2, borderWidth: 4 },
  finger: { backgroundColor: '#ffffff' },
  ring: { borderColor: '#ffffff' },
});
