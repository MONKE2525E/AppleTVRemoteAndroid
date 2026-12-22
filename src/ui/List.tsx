import { Children, cloneElement, isValidElement, useEffect, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { interpolate, interpolateColor, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useColors, useStyles, type Colors } from '../theme/theme';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';
import { Text } from './Text';

/** Rows sit 2dp apart. The group has 20dp outer corners and 4dp inner ones. */
const OUTER = 20;
const INNER = 4;

interface GroupPosition { first?: boolean; last?: boolean }
const corners = ({ first, last }: GroupPosition) => ({
  borderTopLeftRadius: first ? OUTER : INNER,
  borderTopRightRadius: first ? OUTER : INNER,
  borderBottomLeftRadius: last ? OUTER : INNER,
  borderBottomRightRadius: last ? OUTER : INNER,
});

/** Children must be Row, HeroRow, SegmentedRow or SwitchRow; falsy children are skipped. */
export function Section({ title, children }: { title?: string; children: ReactNode }) {
  const styles = useStyles(makeStyles);
  const rows = Children.toArray(children).filter(isValidElement) as ReactElement<GroupPosition>[];
  // Without its own native view, a section's rows sit straight in the page, and Android can leave a row behind when what's above it changes.
  return (
    <View style={styles.section}>
      {title ? <Text variant="section" color="primary" accessibilityRole="header" style={styles.heading}>{title}</Text> : null}
      <View style={styles.group}>
        {rows.map((row, index) => cloneElement(row, { first: index === 0, last: index === rows.length - 1 }))}
      </View>
    </View>
  );
}

interface RowProps extends GroupPosition {
  title: string;
  detail?: string;
  icon?: IconName;
  /** Replaces `icon`, for device logos and colour swatches. */
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: 'button' | 'radio' | 'switch' | 'checkbox' | 'link';
  /** Filled with the accent container, for the current choice. */
  selected?: boolean;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
}

export function Row({ first, last, title, detail, icon, leading, trailing, onPress, onLongPress, accessibilityLabel, accessibilityHint, accessibilityRole, selected, checked, disabled, danger }: RowProps) {
  const styles = useStyles(makeStyles);
  const color = danger ? 'error' : selected ? 'onPrimaryContainer' : 'onSurface';
  const quiet = danger ? 'error' : selected ? 'onPrimaryContainer' : 'onSurfaceVariant';
  const shape = selected ? styles.selected : corners({ first, last });
  const body = (
    <>
      {leading ?? (icon ? <Icon name={icon} color={quiet} /> : null)}
      <View style={styles.text}>
        <Text color={color}>{title}</Text>
        {detail ? <Text variant="small" color={quiet}>{detail}</Text> : null}
      </View>
      {trailing}
    </>
  );
  const style = [styles.row, detail ? styles.tall : null, shape, disabled ? styles.disabled : null];
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Press
      haptic="selection"
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      tint={color}
      accessibilityLabel={accessibilityLabel ?? (detail ? `${title}, ${detail}` : title)}
      accessibilityHint={accessibilityHint}
      accessibilityRole={accessibilityRole}
      selected={selected}
      checked={checked}
      style={style}
    >
      {body}
    </Press>
  );
}

/** The device card at the top of settings. */
export function HeroRow({ first, last, title, detail, leading }: GroupPosition & { title: string; detail: string; leading: ReactNode }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.row, styles.hero, corners({ first, last })]}>
      <View style={styles.avatar}>{leading}</View>
      <View style={styles.text}>
        <Text variant="title" color="onPrimaryContainer">{title}</Text>
        <Text variant="small" color="onPrimaryContainer">{detail}</Text>
      </View>
    </View>
  );
}

export const Value = ({ children }: { children: string }) => <Text variant="small" color="onSurfaceVariant">{children}</Text>;
export const ExternalMark = () => <Icon name="open_in_new" size={20} color="onSurfaceVariant" />;

/** Drawn inside a row that carries the role and state. */
export function SwitchMark({ on }: { on: boolean }) {
  const colors = useColors();
  const progress = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    progress.value = withSpring(on ? 1 : 0, { damping: 18, stiffness: 300, mass: 0.7 });
  }, [on, progress]);
  const { primary, surfaceContainerHighest, outline, onPrimary } = colors;
  const track = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [surfaceContainerHighest, primary]),
    borderColor: interpolateColor(progress.value, [0, 1], [outline, primary]),
  }));
  const thumb = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [outline, onPrimary]),
    transform: [{ translateX: progress.value * 20 }, { scale: interpolate(progress.value, [0, 1], [0.667, 1]) }],
  }));
  return (
    <Animated.View style={[switchStyles.track, track]}>
      <Animated.View style={[switchStyles.thumb, thumb]}>{on ? <Icon name="check" size={16} color="primary" /> : null}</Animated.View>
    </Animated.View>
  );
}

/** Drawn inside a row that carries the role and state. */
export function CheckMark({ on }: { on: boolean }) {
  const colors = useColors();
  return (
    <View style={[switchStyles.box, on ? { backgroundColor: colors.primary, borderColor: colors.primary } : { borderColor: colors.outline }]}>
      {on ? <Icon name="check" size={18} color="onPrimary" /> : null}
    </View>
  );
}

export function SwitchRow({ on, onChange, ...row }: Pick<RowProps, 'first' | 'last' | 'title' | 'detail' | 'icon' | 'accessibilityLabel'> & { on: boolean; onChange: (on: boolean) => void }) {
  return <Row {...row} accessibilityRole="switch" checked={on} onPress={() => onChange(!on)} trailing={<SwitchMark on={on} />} />;
}

export interface Segment<T extends string> { value: T; label: string; icon?: IconName }

/** Two or three joined choices. */
export function SegmentedRow<T extends string>({ first, last, label, value, options, onChange }: GroupPosition & { label: string; value: T; options: readonly Segment<T>[]; onChange: (value: T) => void }) {
  const styles = useStyles(makeStyles);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.row, styles.segments, corners({ first, last })]}>
      {options.map((option, index) => {
        const on = option.value === value;
        const left = on || index === 0 ? 26 : 8;
        const right = on || index === options.length - 1 ? 26 : 8;
        return (
          <Press
            key={option.value}
            haptic="selection"
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            selected={on}
            checked={on}
            tint={on ? 'onPrimary' : 'onSurfaceVariant'}
            onPress={() => onChange(option.value)}
            style={[styles.segment, on ? styles.segmentOn : null, { borderTopLeftRadius: left, borderBottomLeftRadius: left, borderTopRightRadius: right, borderBottomRightRadius: right }]}
          >
            <View style={styles.segmentContent}>
              {option.icon ? <Icon name={option.icon} color={on ? 'onPrimary' : 'onSurfaceVariant'} /> : null}
              <Text variant="section" color={on ? 'onPrimary' : 'onSurfaceVariant'} style={styles.segmentLabel}>{option.label}</Text>
            </View>
          </Press>
        );
      })}
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  section: { marginTop: 24 },
  heading: { marginLeft: 16, marginBottom: 8 },
  group: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 16, minHeight: 60, paddingVertical: 8, paddingHorizontal: 16, backgroundColor: c.well, overflow: 'hidden' },
  tall: { minHeight: 68 },
  text: { flex: 1, minWidth: 0 },
  selected: { backgroundColor: c.primaryContainer, borderRadius: OUTER },
  disabled: { opacity: 0.6 },
  hero: { minHeight: 88, backgroundColor: c.primaryContainer },
  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  segments: { gap: 2, padding: 12, paddingHorizontal: 12 },
  segment: { flex: 1, minHeight: 52, backgroundColor: c.surfaceContainerHigh },
  segmentOn: { backgroundColor: c.primary },
  segmentContent: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 8 },
  segmentLabel: { fontSize: 15, flexShrink: 1 },
});

const switchStyles = StyleSheet.create({
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  track: { width: 52, height: 32, borderRadius: 16, borderWidth: 2 },
  thumb: { position: 'absolute', left: 2, top: 2, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
