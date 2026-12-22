export interface DialSpace {
  width: number;
  height: number;
  /** Rewind and fast forward sit in the bottom corners. */
  corners: boolean;
  /** The handle for apps sits at the bottom edge. */
  handle: boolean;
  /** Pills sit along the top edge. */
  pills: boolean;
}

const MAX = 142;
const MIN = 80;
const GAP = 6;

/** The largest dial that clears the controls around the pad's edge, and where its centre goes. */
export function placeDial({ width, height, corners, handle, pills }: DialSpace): { radius: number; centre: number } {
  const across = width / 2;
  const clear = (radius: number, dx: number) => Math.sqrt(Math.max(0, (radius + GAP) ** 2 - Math.max(0, dx) ** 2));
  for (let radius = MAX; radius >= MIN; radius -= 2) {
    // The settings gear covers the top right 64dp, and the skip buttons 86 by 70dp.
    const top = Math.max(radius + 12, pills ? 58 + radius + GAP : 0, 64 + clear(radius, across - 64));
    const bottom = height - Math.max(radius + 12, handle ? 68 + radius : 0, corners ? 70 + clear(radius, across - 86) : 0);
    if (radius + 8 <= across && top <= bottom) return { radius, centre: Math.min(bottom, Math.max(top, height / 2 - 8)) };
  }
  return { radius: Math.min(MIN, across, height / 2), centre: height / 2 };
}
