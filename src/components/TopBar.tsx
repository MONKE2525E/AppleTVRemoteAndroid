import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { GEOMETRY } from '../adaptive/geometry';
import type { AppleTVDeviceInfo } from '../appletv/types';
import { COLORS } from '../animations/constants';
import { CircleIconButton } from './CircleIconButton';
import { deviceSections } from './DevicePicker';
import { AddDeviceRow, CloseSelectorButton, DeviceRow } from './DeviceRow';
import { DeviceSelectorPill } from './DeviceSelectorPill';
import { MuteIcon, PowerIcon } from './icons/Icons';

interface TopBarProps {
  devices: AppleTVDeviceInfo[];
  connectedDevice: AppleTVDeviceInfo;
  /** Room below the row for the device list before it has to scroll. */
  listMaxHeight?: number;
  muted: boolean;
  selectorOpen: boolean;
  progress: SharedValue<number>;
  scale: number;
  onToggleSelector: () => void;
  onSelectDevice: (deviceId: string) => void;
  onFindDevices: () => void;
  onRequestDeleteDevice: (deviceId: string) => void;
  onToggleMute: () => void;
  onPower: () => void;
  showDeviceControls?: boolean;
}

/**
 * Owns the top row (Mute / device pill / Power) and the device list that
 * opens underneath it. Both are driven by the single `progress` shared value
 * created in RemoteScreen.tsx so the fade-out of Mute/Power, the chevron
 * rotation, and the fade-in of the device list move as one overlapping
 * motion rather than a sequence -- see SELECTOR_SPRING.
 */
export function TopBar({
  devices,
  connectedDevice,
  listMaxHeight,
  muted,
  selectorOpen,
  progress,
  scale,
  onToggleSelector,
  onSelectDevice,
  onFindDevices,
  onRequestDeleteDevice,
  onToggleMute,
  onPower,
  showDeviceControls = true,
}: TopBarProps) {
  const sideButtonStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 1], [1, 0]),
    transform: [{ translateY: interpolate(progress.value, [0, 1], [0, -4]) }],
  }));

  const listStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: interpolate(progress.value, [0, 1], [-6, 0]) }],
  }));

  // Mute / pill / Power share one control size so the row is one even band.
  const rowSize = GEOMETRY.topBarControlSize * scale;
  const listTop = rowSize + 8 * scale;

  return (
    <View pointerEvents="box-none" style={styles.container}>
      <View
        pointerEvents="box-none"
        style={[
          styles.row,
          {
            height: rowSize,
            marginHorizontal: GEOMETRY.topBarSideMargin * scale,
            gap: GEOMETRY.topBarGap * scale,
          },
        ]}
      >
        <Animated.View
          style={[sideButtonStyle, styles.side]}
          pointerEvents={selectorOpen ? 'none' : 'auto'}
          importantForAccessibility={selectorOpen ? 'no-hide-descendants' : 'auto'}
          accessibilityElementsHidden={selectorOpen}
        >
          {showDeviceControls ? <CircleIconButton size={rowSize} onPress={onToggleMute} accessibilityLabel={muted ? 'Unmute' : 'Mute'}>
            <MuteIcon size={rowSize * 0.4} />
          </CircleIconButton> : <View style={{ width: rowSize, height: rowSize }} />}
        </Animated.View>

        <DeviceSelectorPill device={connectedDevice} progress={progress} scale={scale} onPress={onToggleSelector} />

        <Animated.View
          style={[sideButtonStyle, styles.side]}
          pointerEvents={selectorOpen ? 'none' : 'auto'}
          importantForAccessibility={selectorOpen ? 'no-hide-descendants' : 'auto'}
          accessibilityElementsHidden={selectorOpen}
        >
          {showDeviceControls ? <CircleIconButton size={rowSize} onPress={onPower} accessibilityLabel="Power">
            <PowerIcon size={rowSize * 0.4} />
          </CircleIconButton> : <View style={{ width: rowSize, height: rowSize }} />}
        </Animated.View>
      </View>

      <Animated.View
        style={[
          styles.list,
          {
            top: listTop,
            paddingHorizontal: GEOMETRY.topBarSideMargin * scale,
          },
          listStyle,
        ]}
        pointerEvents={selectorOpen ? 'auto' : 'none'}
        importantForAccessibility={selectorOpen ? 'auto' : 'no-hide-descendants'}
        accessibilityElementsHidden={!selectorOpen}
      >
        <ScrollView style={{ maxHeight: listMaxHeight }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
          {deviceSections(devices).map(section => (
            <View key={section.title}>
              <Text accessibilityRole="header" style={[styles.section, { fontSize: 12 * scale }]}>{section.title}</Text>
              {section.devices.map(device => (
                <View
                  key={device.id}
                  style={[styles.deviceLine, { height: GEOMETRY.deviceRowHeight * scale }]}
                >
                  <DeviceRow
                    device={device}
                    selected={device.id === connectedDevice.id}
                    scale={scale}
                    onPress={() => onSelectDevice(device.id)}
                  />
                  <CloseSelectorButton
                    name={device.name}
                    scale={scale}
                    onPress={() => onRequestDeleteDevice(device.id)}
                  />
                </View>
              ))}
            </View>
          ))}
          <AddDeviceRow scale={scale} onPress={onFindDevices} />
        </ScrollView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    zIndex: 20,
    elevation: 20,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  side: {
    flexShrink: 0,
  },
  list: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 21,
    elevation: 21,
  },
  section: {
    color: COLORS.textSecondary,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginTop: 6,
  },
  deviceLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
