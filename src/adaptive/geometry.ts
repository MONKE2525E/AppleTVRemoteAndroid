import type { FoldState } from './types';

export interface Rect { x: number; y: number; width: number; height: number }
export interface Insets { left: number; top: number; right: number; bottom: number }

/**
 * single: a phone. One area; other screens open over the remote.
 * book: unfolded, or any wide screen. The remote fills one half and other screens the other.
 * table: half open like a laptop. The remote lies on the lower half.
 * short: a phone on its side. One area, with the buttons beside the pad.
 */
export type LayoutKind = 'single' | 'book' | 'table' | 'short';

export interface AdaptiveLayout {
  kind: LayoutKind;
  /** Where the remote goes, in window coordinates. Never crosses the hinge or a system bar. */
  main: Rect;
  /** Where every other screen goes, or null when they open over the remote. */
  side: Rect | null;
  /** Puts the remote's buttons beside the pad instead of below it. */
  row: boolean;
  /** The remote's buttons, or in `book` the whole remote, are on the left. */
  mirrored: boolean;
}

export const WIDE = 600;
const SHORT = 480;

/** `fold.bounds` must already be in dp. */
export function computeLayout(window: { width: number; height: number }, insets: Insets, fold: FoldState, remoteSide: 'left' | 'right'): AdaptiveLayout {
  const left = insets.left;
  const top = insets.top;
  const right = window.width - insets.right;
  const bottom = window.height - insets.bottom;
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  const whole = { x: left, y: top, width, height };
  const mirrored = remoteSide === 'left';
  const { bounds } = fold;

  if (fold.posture === 'half_opened' && fold.orientation === 'horizontal' && bounds && bounds.top > top && bounds.bottom < bottom) {
    return {
      kind: 'table',
      side: { x: left, y: top, width, height: bounds.top - top },
      main: { x: left, y: bounds.bottom, width, height: bottom - bounds.bottom },
      row: width >= WIDE,
      mirrored,
    };
  }
  if (height < SHORT && width > height) return { kind: 'short', main: whole, side: null, row: true, mirrored };
  if (width >= WIDE) {
    const hinge = fold.orientation === 'vertical' && bounds && bounds.left > left && bounds.right < right ? bounds : null;
    const middle = left + width / 2;
    const first = { x: left, y: top, width: (hinge?.left ?? middle) - left, height };
    const second = { x: hinge?.right ?? middle, y: top, width: right - (hinge?.right ?? middle), height };
    return { kind: 'book', main: mirrored ? first : second, side: mirrored ? second : first, row: false, mirrored };
  }
  return { kind: 'single', main: whole, side: null, row: false, mirrored };
}
