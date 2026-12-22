import { StyleSheet, Text } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { COLORS } from '../animations/constants';
import { GEOMETRY } from '../adaptive/geometry';
import { deviceKind, kindLabel } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';
import { DeviceIcon } from './icons/DeviceIcons';
import { ChevronIcon } from './icons/Icons';
import { glassButton } from './glassButton';
import { PressableScale } from './PressableScale';

interface DeviceSelectorPillProps {
  device: AppleTVDeviceInfo;
  progress: SharedValue<number>;
  scale: number;
  onPress: () => void;
}

/** Presentational only -- the open/close choreography's spring lives in RemoteScreen.tsx and is shared across every piece that moves. */
export function DeviceSelectorPill({ device, progress, scale, onPress }: DeviceSelectorPillProps) {
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${interpolate(progress.value, [0, 1], [0, 90])}deg` }],
  }));

  const height = GEOMETRY.topBarControlSize * scale;

  return (
    <PressableScale
      onPress={onPress}
      haptic="selection"
      accessibilityLabel={`${kindLabel(device)}: ${device.name}. Double tap to change device.`}
      style={[
        styles.pill,
        {
          height,
          flex: 1,
          paddingHorizontal: GEOMETRY.devicePillHorizontalPadding * scale,
          borderRadius: height / 2,
        },
      ]}
    >
      <DeviceIcon kind={deviceKind(device)} size={16 * scale} color={COLORS.icon} />
      <Text numberOfLines={1} style={[styles.label, { fontSize: 15 * scale, marginHorizontal: 7 * scale }]}>
        {device.name}
      </Text>
      <Animated.View style={chevronStyle}>
        <ChevronIcon size={GEOMETRY.chevronSize * scale} />
      </Animated.View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    ...glassButton,
  },
  label: {
    color: COLORS.icon,
    fontWeight: '600',
  },
});
