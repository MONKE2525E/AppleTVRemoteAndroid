import { useMemo } from 'react';
import { PixelRatio, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRemoteSide } from '../settings/preferences';
import { computeLayout, type AdaptiveLayout } from './geometry';
import { useFoldState } from './useFoldState';

/** Folding only changes this. It never touches the connection or the open screen. */
export function useAdaptiveLayout(): AdaptiveLayout {
  const { width, height } = useWindowDimensions();
  const { left, top, right, bottom } = useSafeAreaInsets();
  const fold = useFoldState();
  const side = useRemoteSide();
  return useMemo(() => {
    // Android reports the hinge in pixels.
    const px = PixelRatio.get();
    const { bounds } = fold;
    const inDp = bounds && { left: bounds.left / px, top: bounds.top / px, right: bounds.right / px, bottom: bounds.bottom / px };
    return computeLayout({ width, height }, { left, top, right, bottom }, { ...fold, bounds: inDp }, side);
  }, [width, height, left, top, right, bottom, fold, side]);
}
