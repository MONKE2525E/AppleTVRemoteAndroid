import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { HapticStyle } from '../haptics/haptics';
import type { Colors } from '../theme/theme';
import { useColors } from '../theme/theme';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';
import { Spinner } from './Spinner';
import { Text } from './Text';

type Kind = 'filled' | 'tonal' | 'key' | 'danger' | 'text';
const KINDS: Record<Kind, [keyof Colors | null, keyof Colors]> = {
  filled: ['primary', 'onPrimary'],
  tonal: ['secondaryContainer', 'onSecondaryContainer'],
  key: ['key', 'onKey'],
  danger: ['error', 'well'],
  text: [null, 'primary'],
};

interface ButtonProps {
  label: string;
  onPress: () => void;
  kind?: Kind;
  icon?: IconName;
  /** 40dp, for a trailing action in a list row. */
  small?: boolean;
  busy?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

export function Button({ label, onPress, kind = 'key', icon, small = false, busy = false, disabled = false, accessibilityLabel, style }: ButtonProps) {
  const colors = useColors();
  const [fill, content] = KINDS[kind];
  const height = small ? 40 : 56;
  return (
    <Press
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityLabel={accessibilityLabel ?? label}
      radius={height / 2}
      pressedRadius={small ? 12 : 16}
      tint={content}
      style={[
        { minHeight: height, paddingHorizontal: small ? 18 : 26 },
        fill ? { backgroundColor: colors[fill] } : null,
        disabled && !busy ? styles.disabled : null,
        style,
      ]}
    >
      <View style={styles.content}>
        {busy ? <Spinner size={20} color={content} /> : icon ? <Icon name={icon} size={20} color={content} /> : null}
        <Text variant={small ? 'section' : 'label'} color={content} numberOfLines={2} style={styles.label}>{label}</Text>
      </View>
    </Press>
  );
}

interface RoundButtonProps {
  icon: IconName;
  accessibilityLabel: string;
  onPress?: () => void;
  onLongPress?: () => void;
  onHold?: (down: boolean) => void;
  size?: number;
  iconSize?: number;
  /** Wider than tall makes a pill. */
  width?: number;
  fill?: keyof Colors | null;
  color?: keyof Colors;
  disabled?: boolean;
  selected?: boolean;
  haptic?: HapticStyle | false;
  style?: StyleProp<ViewStyle>;
}

export function RoundButton({ icon, accessibilityLabel, onPress, onLongPress, onHold, size = 56, iconSize = 24, width = size, fill = 'key', color = 'onKey', disabled, selected, haptic, style }: RoundButtonProps) {
  const colors = useColors();
  return (
    <Press
      onPress={onPress}
      onLongPress={onLongPress}
      onHold={onHold}
      disabled={disabled}
      selected={selected}
      haptic={haptic}
      accessibilityLabel={accessibilityLabel}
      radius={size / 2}
      pressedRadius={size * 0.28}
      tint={color}
      style={[{ width, height: size }, fill ? { backgroundColor: colors[fill] } : null, style]}
    >
      <Icon name={icon} size={iconSize} color={color} />
    </Press>
  );
}

const styles = StyleSheet.create({
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  label: { textAlign: 'center', flexShrink: 1 },
  disabled: { opacity: 0.38 },
});
