import Svg, { Path } from 'react-native-svg';
import { useColors, type Colors } from '../theme/theme';
import { MATERIAL_SYMBOLS, type IconName } from './materialSymbols';

export type { IconName };

/** Decorative: the control around it carries the label. */
export function Icon({ name, size = 24, color = 'onSurface' }: { name: IconName; size?: number; color?: keyof Colors }) {
  const colors = useColors();
  return (
    <Svg width={size} height={size} viewBox="0 -960 960 960">
      <Path d={MATERIAL_SYMBOLS[name]} fill={colors[color]} />
    </Svg>
  );
}
