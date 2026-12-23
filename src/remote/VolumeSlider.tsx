import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { runOnJS } from 'react-native-worklets';
import { useStyles, type Colors } from '../theme/theme';
import { Icon } from '../ui/Icon';
import { ANY_DURATION } from '../ui/touch';

/** Speakers drop commands that arrive faster than this. */
const SEND_EVERY_MS = 120;

interface VolumeSliderProps {
  /** 0 to 1, or null when the speaker hasn't said. */
  volume: number | null;
  muted: boolean;
  onChange: (volume: number) => void;
  /** Whose volume, when there is more than one. */
  label?: string;
  /** 44dp, for one of several. */
  small?: boolean;
}

export function VolumeSlider({ volume, muted, onChange, label = 'Volume', small = false }: VolumeSliderProps) {
  const styles = useStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const level = useSharedValue(volume ?? 0);
  const dragging = useRef(false);
  const sentAt = useRef(0);

  // The speaker's own reports would fight the finger.
  useEffect(() => {
    if (!dragging.current && volume !== null) level.value = withTiming(volume, { duration: 150 });
  }, [volume, level]);

  const set = (next: number, done: boolean) => {
    dragging.current = !done;
    const now = Date.now();
    if (!done && now - sentAt.current < SEND_EVERY_MS) return;
    sentAt.current = now;
    onChange(Math.round(next * 100) / 100);
  };
  const move = (x: number, done: boolean) => {
    'worklet';
    level.value = width > 0 ? Math.min(1, Math.max(0, x / width)) : 0;
    runOnJS(set)(level.value, done);
  };
  const pan = Gesture.Pan()
    .activeOffsetX([-4, 4])
    .onUpdate(event => {
      'worklet';
      move(event.x, false);
    })
    .onEnd(event => {
      'worklet';
      move(event.x, true);
    });
  const tap = Gesture.Tap().maxDuration(ANY_DURATION).onEnd((event, success) => {
    'worklet';
    if (success) move(event.x, true);
  });
  const step = (by: number) => {
    const next = Math.min(1, Math.max(0, (volume ?? 0) + by));
    level.value = next;
    set(next, true);
  };

  const filled = useAnimatedStyle(() => ({ width: Math.max(0, level.value * width - 8) }));
  const empty = useAnimatedStyle(() => ({ left: Math.min(width, level.value * width + 8) }));
  const handle = useAnimatedStyle(() => ({ transform: [{ translateX: Math.min(width - 4, Math.max(0, level.value * width - 2)) }] }));

  return (
    <GestureDetector gesture={Gesture.Exclusive(pan, tap)}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min: 0, max: 100, now: Math.round((volume ?? 0) * 100) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={event => step(event.nativeEvent.actionName === 'increment' ? 0.05 : -0.05)}
        onLayout={event => setWidth(event.nativeEvent.layout.width)}
        style={[styles.slider, small ? styles.small : null]}
      >
        <Animated.View style={[styles.track, styles.empty, empty]} />
        <Animated.View style={[styles.track, styles.filled, muted ? styles.muted : null, filled]} />
        <Animated.View style={[styles.handle, muted ? styles.muted : null, handle]} />
        <View pointerEvents="none" style={[styles.icon, small ? styles.smallIcon : null]}>
          <Icon name={muted ? 'volume_off' : 'volume_up'} size={small ? 20 : 26} color={muted || (volume ?? 0) < 0.16 ? 'onSurface' : 'onPrimary'} />
        </View>
      </View>
    </GestureDetector>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  slider: { height: 64 },
  small: { height: 44 },
  smallIcon: { top: 12 },
  track: { position: 'absolute', top: 4, bottom: 4 },
  filled: { left: 0, backgroundColor: c.primary, borderTopLeftRadius: 20, borderBottomLeftRadius: 20, borderTopRightRadius: 6, borderBottomRightRadius: 6 },
  empty: { right: 0, backgroundColor: c.key, borderTopLeftRadius: 6, borderBottomLeftRadius: 6, borderTopRightRadius: 20, borderBottomRightRadius: 20 },
  handle: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, borderRadius: 2, backgroundColor: c.primary },
  muted: { backgroundColor: c.outlineVariant },
  icon: { position: 'absolute', left: 18, top: 19 },
});
