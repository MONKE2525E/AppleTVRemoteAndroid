import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import Svg, { Line, Path } from 'react-native-svg';
import { runOnJS } from 'react-native-worklets';
import { appleTV } from '../appletv/client';
import type { PlaybackInfo } from '../appletv/types';
import { triggerHaptic } from '../haptics/haptics';
import { useColors, useStyles, type Colors } from '../theme/theme';
import { PRESS_OUT } from '../ui/motion';
import { Text } from '../ui/Text';
import { clock, positionAt } from './position';

/** One turn is four minutes: 24 ticks of ten seconds. */
export const TICK_SECONDS = 10;
const TICK_DEGREES = 15;
const KNOB = 52;
/** The arc stops just short of a full circle, which would draw as nothing. */
const MAX_SWEEP = 345;
/** After a skip, trust the new position over reports that may predate it. */
const SETTLE_MS = 1500;

/** Whole ticks that stay between the start and the end. */
export function clampTicks(ticks: number, position: number, duration: number): number {
  const min = -Math.ceil(position / TICK_SECONDS);
  const max = Math.floor(Math.max(0, duration - position) / TICK_SECONDS);
  return Math.min(max, Math.max(min, ticks));
}

/** The smallest turn between two angles in degrees, so crossing 180 never jumps a whole circle. */
export function turn(from: number, to: number): number {
  'worklet';
  const difference = (to - from) % 360;
  return difference > 180 ? difference - 360 : difference < -180 ? difference + 360 : difference;
}

function arc(ticks: number, centre: number, radius: number): string {
  const sweep = Math.max(-MAX_SWEEP, Math.min(MAX_SWEEP, ticks * TICK_DEGREES));
  if (!sweep) return '';
  const angle = ((sweep - 90) * Math.PI) / 180;
  const large = Math.abs(sweep) > 180 ? 1 : 0;
  return `M${centre} ${centre - radius}A${radius} ${radius} 0 ${large} ${sweep > 0 ? 1 : 0} ${centre + radius * Math.cos(angle)} ${centre + radius * Math.sin(angle)}`;
}

interface SpinRingProps {
  playback: PlaybackInfo & { duration: number };
  radius: number;
  centre: number;
  /** Shows where the skip lands along the bottom of the pad. */
  line: boolean;
}

/** Spin to choose a point, let go to skip there. */
export function SpinRing({ playback, radius, centre, line }: SpinRingProps) {
  const styles = useStyles(makeStyles);
  const colors = useColors();
  const [now, setNow] = useState(Date.now);
  const [ticks, setTicks] = useState(0);
  const [skipped, setSkipped] = useState<{ position: number; at: number } | null>(null);
  const angle = useSharedValue(0);
  const last = useSharedValue(0);
  const size = radius * 2;
  const track = radius - 34;

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  const { duration } = playback;
  const trusted = skipped && (now - skipped.at < SETTLE_MS || (playback.receivedAt ?? 0) <= skipped.at);
  const base = trusted
    ? { ...playback, elapsedTime: skipped.position, receivedAt: skipped.at }
    : playback;
  const live = positionAt(base, now) ?? 0;
  // The start of a spin is fixed, so the target doesn't drift while the finger is down.
  const start = useRef<number | null>(null);
  const position = start.current ?? live;
  const target = Math.min(duration, Math.max(0, position + ticks * TICK_SECONDS));

  const shown = useRef(0);
  const begin = () => { start.current = live; };
  const move = (raw: number) => {
    const next = clampTicks(raw, start.current ?? live, duration);
    if (next === shown.current) return;
    shown.current = next;
    triggerHaptic('selection');
    setTicks(next);
  };
  const skip = (count: number) => {
    const from = start.current ?? live;
    start.current = null;
    shown.current = 0;
    setTicks(0);
    if (!count) return;
    // Relative, because the position the app last heard may be out of date.
    const to = Math.min(duration, Math.max(0, from + count * TICK_SECONDS));
    const at = Date.now();
    setNow(at);
    setSkipped({ position: to, at });
    appleTV.skipBy(count * TICK_SECONDS);
  };
  const release = (success: boolean) => skip(success ? shown.current : 0);

  const spin = Gesture.Pan()
    .minDistance(0)
    .maxPointers(1)
    .onStart(event => {
      'worklet';
      last.value = (Math.atan2(event.y - radius, event.x - radius) * 180) / Math.PI;
      angle.value = 0;
      runOnJS(begin)();
    })
    .onUpdate(event => {
      'worklet';
      const next = (Math.atan2(event.y - radius, event.x - radius) * 180) / Math.PI;
      angle.value += turn(last.value, next);
      last.value = next;
      runOnJS(move)(Math.round(angle.value / TICK_DEGREES));
    })
    .onFinalize((_event, success) => {
      'worklet';
      // Back to the top the short way round.
      angle.value = angle.value % 360;
      angle.value = withSpring(0, PRESS_OUT);
      runOnJS(release)(success);
    });

  const knob = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.value}deg` }] }));
  const marks = useMemo(() => Array.from({ length: 24 }, (_, i) => (
    <Line
      key={i}
      x1={radius} y1={radius - track - 5} x2={radius} y2={radius - track + 5}
      stroke={colors.onSurfaceVariant} strokeOpacity={0.45} strokeWidth={2} strokeLinecap="round"
      transform={`rotate(${i * TICK_DEGREES} ${radius} ${radius})`}
    />
  )), [colors, radius, track]);
  const delta = ticks * TICK_SECONDS;

  return (
    <>
      <GestureDetector gesture={spin}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Spin to skip"
          accessibilityValue={{ min: 0, max: Math.round(duration), now: Math.round(target), text: clock(target) }}
          accessibilityActions={[{ name: 'increment', label: 'Forward 10 seconds' }, { name: 'decrement', label: 'Back 10 seconds' }]}
          onAccessibilityAction={event => skip(clampTicks(event.nativeEvent.actionName === 'increment' ? 1 : -1, live, duration))}
          style={[styles.dial, { width: size, height: size, borderRadius: radius, marginLeft: -radius, top: centre - radius }]}
        >
          <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
            {marks}
            <Path d={arc(ticks, radius, track)} fill="none" stroke={colors.primary} strokeWidth={6} strokeLinecap="round" />
          </Svg>
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, knob]}>
            <View style={[styles.knob, { left: radius - KNOB / 2, top: radius - track - KNOB / 2 }]} />
          </Animated.View>
          <Text style={[styles.time, target >= 3600 ? styles.longTime : null]}>{clock(target)}</Text>
          <Text variant="section" color="primary" style={styles.delta}>
            {delta ? `${delta > 0 ? '+' : '−'}${clock(Math.abs(delta))}` : 'Spin to skip'}
          </Text>
        </View>
      </GestureDetector>
      {line ? (
        <View pointerEvents="none" style={styles.line}>
          <View style={styles.bar}><View style={[styles.done, { width: `${(target / duration) * 100}%` }]} /></View>
          <View style={styles.ends}>
            <Text variant="small" color="onSurfaceVariant" style={styles.digits}>0:00</Text>
            <Text variant="small" color="onSurfaceVariant" style={styles.digits}>{clock(duration)}</Text>
          </View>
        </View>
      ) : null}
    </>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  dial: { position: 'absolute', left: '50%', backgroundColor: c.surfaceContainerHigh, alignItems: 'center', justifyContent: 'center' },
  knob: { position: 'absolute', width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: c.primary },
  time: { fontFamily: 'GoogleSansFlex-SemiBold', fontSize: 34, lineHeight: 40, fontVariant: ['tabular-nums'] },
  longTime: { fontSize: 28 },
  delta: { fontSize: 15, fontVariant: ['tabular-nums'] },
  line: { position: 'absolute', left: 28, right: 28, bottom: 24 },
  bar: { height: 6, borderRadius: 3, backgroundColor: c.surfaceContainerHighest, overflow: 'hidden', marginBottom: 6 },
  done: { height: 6, borderRadius: 3, backgroundColor: c.primary },
  ends: { flexDirection: 'row', justifyContent: 'space-between' },
  digits: { fontVariant: ['tabular-nums'] },
});
