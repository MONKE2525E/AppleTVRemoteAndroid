import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { COLORS } from '../../animations/constants';
import type { DeviceKind } from '../../appletv/types';

/**
 * Original, generic drawings of each sort of device. Every one has its own
 * silhouette so they stay apart at the 16dp size of the device pill. No logos,
 * letters or brand colours.
 */
export function DeviceIcon({ kind, size = 20, color = COLORS.icon }: { kind: DeviceKind; size?: number; color?: string }) {
  const line = { stroke: color, strokeWidth: 1.9, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {kind === 'apple_tv' ? (
        // Puck: a low box seen slightly from above.
        <>
          <Rect x="2.5" y="7" width="19" height="11" rx="4" {...line} />
          <Path d="M3.5 12.5h17" {...line} />
          <Circle cx="12" cy="15.4" r="1.1" fill={color} />
        </>
      ) : kind === 'roku' ? (
        // A TV with its streaming box underneath.
        <>
          <Rect x="4" y="3" width="16" height="11" rx="1.5" {...line} />
          <Rect x="6" y="17" width="12" height="5" rx="1.5" fill={color} />
        </>
      ) : kind === 'fire_tv' ? (
        // HDMI stick, standing on end.
        <>
          <Rect x="9" y="2" width="6" height="5" rx="1" {...line} />
          <Rect x="6.5" y="7" width="11" height="15" rx="3.5" {...line} />
          <Circle cx="12" cy="17.5" r="1.3" fill={color} />
        </>
      ) : kind === 'android_tv' ? (
        // Wide screen on two feet with a play mark.
        <>
          <Rect x="2.5" y="4" width="19" height="13.5" rx="2" {...line} />
          <Path d="M7.5 18.5L6 21M16.5 18.5L18 21" {...line} />
          <Path d="M10 7.6v6.3l5-3.15z" fill={color} />
        </>
      ) : kind === 'homepod' ? (
        // Rounded mesh speaker.
        <>
          <Path d="M12 3c5 0 7.5 2.6 7.5 9S17 21 12 21s-7.5-2.6-7.5-9S7 3 12 3z" {...line} />
          <Path d="M6.5 6.5Q12 10 17.5 6.5" {...line} />
          <Circle cx="9" cy="12.5" r="1" fill={color} />
          <Circle cx="15" cy="12.5" r="1" fill={color} />
          <Circle cx="12" cy="15" r="1" fill={color} />
          <Circle cx="9" cy="17.5" r="1" fill={color} />
          <Circle cx="15" cy="17.5" r="1" fill={color} />
        </>
      ) : (
        // Any other speaker: a square-shouldered cabinet with two drivers.
        <>
          <Rect x="5.5" y="2.5" width="13" height="19" rx="1.5" {...line} />
          <Circle cx="12" cy="14.5" r="3.5" {...line} />
          <Circle cx="12" cy="7" r="1.5" fill={color} />
        </>
      )}
    </Svg>
  );
}
