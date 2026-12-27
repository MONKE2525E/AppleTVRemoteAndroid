/**
 * A tap may be held for any length: a long press, where there is one, takes over by itself.
 * A shorter limit than the long press left a gap where letting go did nothing.
 */
export const ANY_DURATION = 2 ** 31 - 1;
/** For gestures that are cancelled by leaving their view rather than by how far the finger moved. */
export const ANY_DISTANCE = 10_000;
export const LONG_PRESS_MS = 420;
/** When a button that repeats while held goes down. A quicker tap is sent as the finger lifts, so neither feels late. */
export const REPEAT_PRESS_MS = 120;
