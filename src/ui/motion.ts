import { Easing, FadeIn, FadeOut, SlideInDown, SlideOutDown, withTiming, ZoomIn } from 'react-native-reanimated';

/** Reanimated turns these off itself when the phone asks for reduced motion. */
export const PRESS_IN = { duration: 80 };
export const PRESS_OUT = { damping: 14, stiffness: 320, mass: 0.7 };

const DECELERATE = Easing.bezier(0.05, 0.7, 0.1, 1);
/** Sheets follow the finger, then settle with a small overshoot. */
export const SHEET_OPEN = { damping: 24, stiffness: 240, mass: 0.8 };
export const SHEET_CLOSE = { damping: 28, stiffness: 260, mass: 0.7, overshootClamping: true };
/** Share of a sheet a pull must cover, or a flick speed in dp/s, to open or dismiss it. */
export const SHEET_COMMIT = 0.28;
export const SHEET_FLICK = 450;

export const FADE_IN = FadeIn.duration(220);
export const FADE_OUT = FadeOut.duration(140);
export const PAGE_IN = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ translateX: 48 }] },
    animations: {
      opacity: withTiming(1, { duration: 200 }),
      transform: [{ translateX: withTiming(0, { duration: 380, easing: DECELERATE }) }],
    },
  };
};
export const PAGE_OUT = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ translateX: 0 }] },
    animations: {
      opacity: withTiming(0, { duration: 140 }),
      transform: [{ translateX: withTiming(48, { duration: 180 }) }],
    },
  };
};
export const RISE_IN = SlideInDown.duration(380).easing(DECELERATE);
export const RISE_OUT = SlideOutDown.duration(200);
export const POP_IN = ZoomIn.duration(260).easing(DECELERATE).withInitialValues({ transform: [{ scale: 0.88 }] });
