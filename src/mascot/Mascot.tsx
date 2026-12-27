import { useEffect } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, interpolateColor, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import type { AppIconName } from '../settings/preferences';
import { MATERIAL_SYMBOLS, type IconName } from '../ui/materialSymbols';
import art from './art';
import type { MascotState } from './useMascot';

const BOX = { width: 56, height: 76 };
/** The body's corner inside the box. */
const LEFT = (BOX.width - art.body.width) / 2;
const TOP = 3;
/** How far the iris can move before it covers the D-pad's dots, in art units. */
const REACH = 5;
/** Shut lids leave a sliver of white, which reads as a closed eye. */
const SHUT = 0.9;
/** The play and pause symbol is small within its own box. */
const PLAY = 10;
const BLINK = { duration: 90 };

/** The remote from the app icon, alive. `mascot` tells it what to do; blinking and breathing look after themselves. */
export function Mascot({ mascot, name, height }: { mascot: MascotState; name: AppIconName; height: number }) {
  const u = height / BOX.height;
  const { side, body, pupil, dots, accent, quiet } = art.colors[name];
  const blink = useSharedValue(0);
  const breath = useSharedValue(0);

  useEffect(() => {
    const once = (wait: number) => [withDelay(wait, withTiming(1, BLINK)), withTiming(0, BLINK)] as const;
    // Uneven gaps and one double, so it never looks like a clock.
    blink.value = withRepeat(withSequence(...once(2600), ...once(3900), ...once(120), ...once(3100)), -1);
    breath.value = withRepeat(withTiming(1, { duration: 1700, easing: Easing.inOut(Easing.ease) }), -1, true);
    return () => {
      cancelAnimation(blink);
      cancelAnimation(breath);
    };
  }, [blink, breath]);

  // Taken apart here, so the animations only capture what they read.
  const { lookX, lookY, finger, padX, padY, lid, smile, press, lift, squash, leanX, leanY } = mascot;
  const whole = useAnimatedStyle(() => {
    const flat = squash.value * 0.09 - breath.value * 0.012;
    return {
      transform: [
        { translateX: leanX.value * 5 * u },
        { translateY: (leanY.value * 4 - lift.value * 13) * u },
        { scaleX: 1 + flat * 0.7 },
        { scaleY: 1 - flat },
      ],
    };
  });
  const turned = useAnimatedStyle(() => ({ transform: [{ rotate: `${art.tilt + leanX.value * 7}deg` }] }));
  const face = useAnimatedStyle(() => ({
    transform: [{ translateY: press.value * art.depth * 0.8 * u }, { rotate: `${art.tilt + leanX.value * 7}deg` }],
  }));
  const shadow = useAnimatedStyle(() => ({
    opacity: 0.2 - lift.value * 0.1,
    transform: [{ translateX: leanX.value * 3 * u }, { scaleX: 1 - lift.value * 0.25 }],
  }));
  const iris = useAnimatedStyle(() => {
    const { touch, x, y } = finger;
    const dx = x.value - padX.value;
    const dy = y.value - padY.value;
    // Close to the middle it looks straight at you. Farther out it stops at the edge of the eye.
    const far = Math.max(1, Math.hypot(dx, dy) / (30 * u));
    const on = touch.value;
    return {
      transform: [
        { translateX: (lookX.value * (1 - on) + (dx / (30 * u) / far) * on) * REACH * u },
        { translateY: (lookY.value * (1 - on) + (dy / (30 * u) / far) * on) * REACH * u },
      ],
    };
  });
  const upper = useAnimatedStyle(() => ({ transform: [{ translateY: (Math.max(blink.value, lid.value) * SHUT - 1) * 37 * u }] }));
  const lower = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - smile.value) * 20 * u }] }));
  const mouth = useAnimatedStyle(() => ({ transform: [{ scale: 1 - press.value * 0.12 }] }));
  const lit = useAnimatedStyle(() => ({ opacity: smile.value }));

  const circle = (r: number, x: number, y: number, fill: string): ViewStyle => ({
    position: 'absolute', left: (x - r) * u, top: (y - r) * u, width: r * 2 * u, height: r * 2 * u, borderRadius: r * u, backgroundColor: fill,
  });
  const plate = (top: number, fill: string): ViewStyle => ({
    position: 'absolute', left: LEFT * u, top: top * u, width: art.body.width * u, height: art.body.height * u, borderRadius: art.body.radius * u, backgroundColor: fill,
  });
  const onBody = (part: { x: number; y: number; r: number }, fill: string) => circle(part.r, part.x - art.body.x, part.y - art.body.y, fill);
  const eyeR = art.eye.r + 0.5;
  const inEye = (part: { x: number; y: number; r: number }, fill: string) => circle(part.r, part.x - art.eye.x + eyeR, part.y - art.eye.y + eyeR, fill);

  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ width: BOX.width * u, height }}>
      <Animated.View style={[{ position: 'absolute', left: 11 * u, top: 70 * u, width: 32 * u, height: 5 * u, borderRadius: 3 * u, backgroundColor: side }, shadow]} />
      <Animated.View style={[StyleSheet.absoluteFill, styles.standing, whole]}>
        <Animated.View style={[plate(TOP + art.depth, side), turned]} />
        <Animated.View style={[plate(TOP, body), face]}>
          {/* The clip has the body's colour and is a little larger, so shut lids leave no white edge. */}
          <View style={[onBody({ ...art.eye, r: eyeR }, body), styles.clip]}>
            <View style={circle(art.eye.r, eyeR, eyeR, '#ffffff')} />
            {art.dots.map((part, index) => (
              <Dot key={index} index={index} mascot={mascot} rest={dots} lit={accent} style={inEye(part, dots)} />
            ))}
            <Animated.View style={[circle(art.iris.r, eyeR, eyeR, accent), iris]}>
              <View style={circle(art.pupil.r, art.iris.r, art.iris.r, pupil)} />
              <View style={circle(art.shine.r, art.iris.r + art.shine.x - art.iris.x, art.iris.r + art.shine.y - art.iris.y, '#ffffff')} />
            </Animated.View>
            <Animated.View style={[circle(24, eyeR, eyeR + 28, body), lower]} />
            <Animated.View style={[{ position: 'absolute', left: -3 * u, top: -u, width: 40 * u, height: 36 * u, borderBottomLeftRadius: 16 * u, borderBottomRightRadius: 16 * u, backgroundColor: body }, upper]} />
          </View>
          <Animated.View style={[onBody(art.mouth.play, quiet), styles.centre, mouth]}>
            <Symbol name="play_pause" size={PLAY * u} color="#ffffff" />
            {/* Lit, as on the remote while something plays. */}
            <Animated.View style={[StyleSheet.absoluteFill, styles.centre, { borderRadius: art.mouth.play.r * u, backgroundColor: dots }, lit]}>
              <Symbol name="play_pause" size={PLAY * u} color={pupil} />
            </Animated.View>
          </Animated.View>
          <Animated.View style={[onBody(art.mouth.back, accent), styles.centre, mouth]}><Symbol name="arrow_back" size={9 * u} color="#ffffff" /></Animated.View>
          <Animated.View style={[onBody(art.mouth.home, quiet), styles.centre, mouth]}><Symbol name="home" size={7 * u} color="#ffffff" /></Animated.View>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

function Symbol({ name, size, color }: { name: IconName; size: number; color: string }) {
  return <Svg width={size} height={size} viewBox="0 -960 960 960"><Path d={MATERIAL_SYMBOLS[name]} fill={color} /></Svg>;
}

function Dot({ index, mascot, rest, lit, style }: { index: number; mascot: MascotState; rest: string; lit: string; style: ViewStyle }) {
  const { dot, glow } = mascot;
  const animated = useAnimatedStyle(() => {
    const on = dot.value === index ? glow.value : 0;
    return { backgroundColor: interpolateColor(on, [0, 1], [rest, lit]), transform: [{ scale: 1 + on * 0.9 }] };
  });
  return <Animated.View style={[style, animated]} />;
}

const styles = StyleSheet.create({
  standing: { transformOrigin: 'bottom' },
  clip: { overflow: 'hidden' },
  centre: { alignItems: 'center', justifyContent: 'center' },
});
