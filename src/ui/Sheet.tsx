import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, type ScrollViewProps, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { runOnJS } from 'react-native-worklets';
import { triggerHaptic } from '../haptics/haptics';
import { useStyles, type Colors } from '../theme/theme';
import { SHEET_CLOSE, SHEET_COMMIT, SHEET_FLICK, SHEET_OPEN } from './motion';
import { Text } from './Text';

/** Drives a Sheet, and lets a handle elsewhere on screen pull it open with the finger. */
export interface SheetMotion {
  /** 0 closed, 1 open. Springs a little past 1. */
  progress: SharedValue<number>;
  height: SharedValue<number>;
  /** Where the sheet is heading, so a finger's release and React's state change don't both animate it. */
  target: SharedValue<number>;
}

export function useSheetMotion(): SheetMotion {
  const progress = useSharedValue(0);
  const height = useSharedValue(0);
  const target = useSharedValue(0);
  return { progress, height, target };
}

/** `velocity` in dp/s, positive downwards. */
export function settleSheet({ progress, height, target }: SheetMotion, open: boolean, velocity: number) {
  'worklet';
  target.value = open ? 1 : 0;
  progress.value = withSpring(open ? 1 : 0, {
    ...(open ? SHEET_OPEN : SHEET_CLOSE),
    velocity: height.value > 0 ? -velocity / height.value : 0,
  });
}

/** Extra sheet below the screen edge, so the opening overshoot never shows a gap. */
const TAIL = 48;

/** Material's widest bottom sheet. On a wider screen it sits in the middle. */
const MAX_WIDTH = 640;

/** How far the sheet's list is scrolled. */
const SheetScrollContext = createContext<SharedValue<number> | null>(null);

/** A list in a sheet. At its top, dragging down moves the sheet instead. Elsewhere it is an ordinary list. */
export function SheetScroll(props: Omit<ScrollViewProps, 'onScroll'>) {
  const offset = useContext(SheetScrollContext);
  const onScroll = useAnimatedScrollHandler(event => {
    if (offset) offset.value = event.contentOffset.y;
  });
  useEffect(() => () => { if (offset) offset.value = 0; }, [offset]);
  return <Animated.ScrollView showsVerticalScrollIndicator={false} scrollEventThrottle={16} {...props} onScroll={onScroll} />;
}

export interface SheetPull {
  /** From near to far. A fast flick goes straight to the last one. */
  steps: readonly { label: string; onPull: () => void }[];
  /** Pulls start anywhere instead of only at the title, so what is in the sheet can't scroll. */
  anywhere?: boolean;
  /** What is in the sheet takes drags itself, so only the title moves it. */
  titleOnly?: boolean;
}

/** How far up, in dp of finger, each step is. The last one of several is further away. */
const PULL_NEAR = 56;
const PULL_FAR = 190;
/** A flick in dp/s that skips the steps in between. */
const PULL_FAST = 2200;
/** The sheet trails the finger, up to this far. */
const PULL_DRAG = 0.6;
const PULL_MAX = 200;

/** The step a pull has reached, or -1. `velocity` in dp/s, positive downwards. */
export function pullStep(distance: number, velocity: number, steps: number): number {
  'worklet';
  if (steps === 0 || velocity > SHEET_FLICK) return -1;
  if (velocity < -PULL_FAST) return steps - 1;
  if (steps > 1 && distance >= PULL_FAR) return steps - 1;
  return distance >= PULL_NEAR || velocity < -SHEET_FLICK ? 0 : -1;
}

interface SheetProps {
  motion: SheetMotion;
  open: boolean;
  /** Renders the contents before the sheet is open, while it is being pulled up. */
  active?: boolean;
  onClose: () => void;
  title: string;
  /** Fills the screen below the status bar. Otherwise the sheet is as tall as its contents. */
  tall?: boolean;
  /** What pulling the open sheet further up does. */
  pull?: SheetPull;
  children: ReactNode;
}

/** A Material bottom sheet over the whole window. Drag it down from anywhere, or flick it, to close it. */
export function Sheet({ motion, open, active = open, onClose, title, tall = false, pull, children }: SheetProps) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { progress, height, target } = motion;
  // Contents stay mounted once shown, so the sheet closes with them and reopens at once.
  const [shown, setShown] = useState(false);
  if (active && !shown) setShown(true);

  useEffect(() => {
    if (target.value !== (open ? 1 : 0)) settleSheet({ progress, height, target }, open, 0);
  }, [open, progress, height, target]);

  const dragging = useSharedValue(false);
  /** How far the sheet is pulled above where it rests. */
  const lift = useSharedValue(0);
  const reached = useSharedValue(-1);
  const steps = pull?.steps.length ?? 0;
  const [hint, setHint] = useState(0);
  const reach = (step: number) => {
    if (step >= 0) triggerHaptic('selection');
    setHint(Math.max(0, step));
  };
  const finishPull = (step: number) => pull?.steps[step]?.onPull();
  const scrolled = useSharedValue(0);
  const makeDrag = (up: boolean) => Gesture.Pan()
    .activeOffsetY(up ? [-6, 6] : 6)
    .onStart(() => {
      'worklet';
      dragging.value = true;
    })
    .onUpdate(event => {
      'worklet';
      if (height.value > 0) progress.value = Math.min(1, Math.max(0, 1 - event.translationY / height.value));
      if (steps === 0) return;
      const up = Math.max(0, -event.translationY);
      lift.value = Math.min(PULL_MAX, up * PULL_DRAG);
      const step = pullStep(up, 0, steps);
      if (step === reached.value) return;
      reached.value = step;
      runOnJS(reach)(step);
    })
    .onEnd((event, success) => {
      'worklet';
      if (!success) return;
      const step = event.translationY < 0 ? pullStep(-event.translationY, event.velocityY, steps) : -1;
      if (step >= 0) runOnJS(finishPull)(step);
      const close = step < 0 && (event.velocityY > SHEET_FLICK || (event.velocityY > -SHEET_FLICK && progress.value < 1 - SHEET_COMMIT));
      settleSheet({ progress, height, target }, !close, event.velocityY);
      if (close) runOnJS(onClose)();
    })
    .onFinalize((_event, success) => {
      'worklet';
      if (!dragging.value) return;
      dragging.value = false;
      lift.value = withSpring(0, SHEET_CLOSE);
      reached.value = -1;
      // Another gesture or the system took the touch: go back to open.
      if (!success) settleSheet({ progress, height, target }, true, 0);
    });
  const drag = makeDrag(steps > 0);
  // Over the list, a drag only takes hold downwards and from the top. Otherwise the list scrolls.
  const dragBody = pull?.anywhere ? makeDrag(true) : makeDrag(false)
    .enabled(!pull?.titleOnly)
    .failOffsetY(-6)
    .onTouchesDown((_event, manager) => {
      'worklet';
      if (scrolled.value > 0) manager.fail();
    });
  const tap = Gesture.Tap().onEnd((_event, success) => {
    'worklet';
    if (success) runOnJS(onClose)();
  });

  const scrimStyle = useAnimatedStyle(() => ({ opacity: interpolate(progress.value, [0, 1], [0, 0.5], 'clamp') }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * (height.value || window.height) - lift.value }],
  }));
  const under = useAnimatedStyle(() => ({ height: lift.value }));
  const hintStyle = useAnimatedStyle(() => ({ opacity: interpolate(lift.value, [12, PULL_NEAR * PULL_DRAG], [0, 1], 'clamp') }));
  const top = insets.top + (tall ? 40 : 8);
  const side = Math.max(0, (window.width - MAX_WIDTH) / 2);
  // The sheet only needs to clear what a cutout or bar takes beyond its own side.
  const padLeft = Math.max(0, insets.left - side);
  const padRight = Math.max(0, insets.right - side);

  return (
    <View
      pointerEvents={open ? 'auto' : 'none'}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!open}
      accessibilityViewIsModal={open}
      style={StyleSheet.absoluteFill}
    >
      <Animated.View style={[styles.scrim, scrimStyle]}>
        <Pressable accessibilityLabel={`Close ${title.toLowerCase()}`} style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>
      {steps > 0 ? (
        <Animated.View pointerEvents="none" style={[styles.under, { left: side, right: side }, under]}>
          <Animated.View style={[styles.hint, { paddingBottom: insets.bottom }, hintStyle]}>
            <Text variant="section" color="primary">{pull?.steps[hint]?.label}</Text>
          </Animated.View>
        </Animated.View>
      ) : null}
      <Animated.View
        onLayout={event => { height.value = event.nativeEvent.layout.height - TAIL; }}
        style={[
          styles.sheet,
          tall ? { top } : { maxHeight: window.height - top + TAIL },
          { left: side, right: side, paddingLeft: padLeft, paddingRight: padRight, paddingBottom: TAIL },
          sheetStyle,
        ]}
      >
        <GestureDetector gesture={Gesture.Exclusive(drag, tap)}>
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel={`Close ${title.toLowerCase()}`}
            accessibilityActions={[{ name: 'activate' }, ...(pull?.steps ?? []).map(({ label }) => ({ name: label, label }))]}
            onAccessibilityAction={event => {
              const { actionName } = event.nativeEvent;
              if (actionName === 'activate') onClose();
              else pull?.steps.find(({ label }) => label === actionName)?.onPull();
            }}
            onAccessibilityTap={onClose}
          >
            <View style={styles.handle}><View style={styles.grip} /></View>
            <Text variant="title" style={styles.title} numberOfLines={1}>{title}</Text>
          </View>
        </GestureDetector>
        <GestureDetector gesture={dragBody}>
          <View collapsable={false} style={tall ? styles.fill : styles.shrink}>
            <SheetScrollContext.Provider value={scrolled}>{shown ? children : null}</SheetScrollContext.Provider>
          </View>
        </GestureDetector>
      </Animated.View>
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: '#000' },
  sheet: {
    position: 'absolute', bottom: -TAIL,
    borderTopLeftRadius: 32, borderTopRightRadius: 32, backgroundColor: c.page, overflow: 'hidden',
  },
  handle: { height: 32, alignItems: 'center', justifyContent: 'center' },
  grip: { width: 32, height: 4, borderRadius: 2, backgroundColor: c.onSurfaceVariant, opacity: 0.5 },
  title: { marginLeft: 20, marginBottom: 12 },
  under: { position: 'absolute', bottom: 0, backgroundColor: c.page, overflow: 'hidden', justifyContent: 'flex-end' },
  hint: { alignItems: 'center', paddingTop: 8 },
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
});
