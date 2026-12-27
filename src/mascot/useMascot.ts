import { useMemo } from 'react';
import { Easing, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import type { RemoteButton } from '../appletv/types';

/** Up, right, down, left: the order of the dots in art.js. */
const ARROWS: Partial<Record<RemoteButton, { dot: number; x: number; y: number }>> = {
  UP: { dot: 0, x: 0, y: -1 },
  RIGHT: { dot: 1, x: 1, y: 0 },
  DOWN: { dot: 2, x: 0, y: 1 },
  LEFT: { dot: 3, x: -1, y: 0 },
};
/** Up and to the right, as on the app icon. */
const REST = { x: 0.48, y: -0.48 };
const OUT = Easing.bezier(0.23, 1, 0.32, 1);
const IN_OUT = Easing.inOut(Easing.ease);
const SETTLE = { damping: 11, stiffness: 260, mass: 0.7 };
const LOOK = { duration: 260, easing: OUT };

/** The remote's body language. Everything runs on the UI thread, and Reanimated leaves the movement out when the phone asks for reduced motion. */
export function useMascot() {
  /** Where the eye looks: -1 to 1 each way. */
  const lookX = useSharedValue(REST.x);
  const lookY = useSharedValue(REST.y);
  /** The eye follows a finger instead while `touch` is 1. Points are in the touchpad, whose middle is `padX`, `padY`. */
  const touch = useSharedValue(0);
  const fingerX = useSharedValue(0);
  const fingerY = useSharedValue(0);
  const padX = useSharedValue(1);
  const padY = useSharedValue(1);
  /** Upper lid, 0 open to 1 shut. */
  const lid = useSharedValue(0);
  /** Lower lid, raised by a smile. */
  const smile = useSharedValue(0);
  /** The body pushed down into its side, like a key. */
  const press = useSharedValue(0);
  const lift = useSharedValue(0);
  const squash = useSharedValue(0);
  const leanX = useSharedValue(0);
  const leanY = useSharedValue(0);
  const dot = useSharedValue(-1);
  const glow = useSharedValue(0);

  return useMemo(() => {
    const look = (x: number, y: number) => {
      lookX.value = withTiming(x, LOOK);
      lookY.value = withTiming(y, LOOK);
    };
    return {
      lookX, lookY, finger: { touch, x: fingerX, y: fingerY }, padX, padY, lid, smile, press, lift, squash, leanX, leanY, dot, glow,
      look,
      rest: () => look(REST.x, REST.y),
      /** Looks from side to side until told to look somewhere else. */
      search: () => {
        lookY.value = withTiming(-0.35, LOOK);
        lookX.value = withRepeat(withSequence(
          withTiming(0.95, { duration: 420, easing: IN_OUT }),
          withDelay(500, withTiming(-0.95, { duration: 620, easing: IN_OUT })),
          withDelay(500, withTiming(0.95, { duration: 1 })),
        ), -1, true);
      },
      tap: () => {
        press.value = withSequence(withTiming(1, { duration: 80 }), withSpring(0, SETTLE));
        lid.value = withSequence(withTiming(1, { duration: 80 }), withTiming(0, { duration: 160 }));
      },
      /** Leans the way an arrow goes and lights that side of the D-pad. */
      nudge: (button: RemoteButton) => {
        const arrow = ARROWS[button];
        if (!arrow) return;
        dot.value = arrow.dot;
        glow.value = withSequence(withTiming(1, { duration: 80 }), withDelay(140, withTiming(0, { duration: 260 })));
        leanX.value = withSequence(withTiming(arrow.x, { duration: 90 }), withSpring(0, SETTLE));
        leanY.value = withSequence(withTiming(arrow.y, { duration: 90 }), withSpring(0, SETTLE));
      },
      /** A second, as long as a held button stays down on the TV. */
      hold: () => {
        press.value = withSequence(withTiming(1, { duration: 120 }), withDelay(880, withSpring(0, SETTLE)));
        lid.value = withSequence(withTiming(0.55, { duration: 120 }), withDelay(880, withTiming(0, { duration: 160 })));
      },
      cheer: (after = 0) => {
        smile.value = withDelay(after, withSequence(withTiming(1, { duration: 160 }), withDelay(900, withTiming(0, { duration: 200 }))));
        squash.value = withDelay(after, withSequence(
          withTiming(1, { duration: 110 }), withTiming(-0.5, { duration: 140 }), withTiming(0, { duration: 170 }),
          withTiming(0.8, { duration: 80 }), withSpring(0, SETTLE),
        ));
        lift.value = withDelay(after + 110, withSequence(
          withTiming(1, { duration: 200, easing: Easing.out(Easing.ease) }), withTiming(0, { duration: 180, easing: Easing.in(Easing.ease) }),
        ));
      },
    };
    // Shared values never change identity.
  }, [lookX, lookY, touch, fingerX, fingerY, padX, padY, lid, smile, press, lift, squash, leanX, leanY, dot, glow]);
}

export type MascotState = ReturnType<typeof useMascot>;
