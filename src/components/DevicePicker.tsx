import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { COLORS } from '../animations/constants';
import type { appleTV } from '../appletv/client';
import {
  deviceKind,
  errorCode,
  isAirPlayTarget,
  isControllable,
  isNetworkCode,
  kindLabel,
} from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';
import { DeviceIcon } from './icons/DeviceIcons';
import { PressableScale } from './PressableScale';

/** TVs first, then speakers. Empty sections are left out. */
export function deviceSections(devices: AppleTVDeviceInfo[]) {
  return [
    { title: 'TVs', devices: devices.filter(d => !isAirPlayTarget(d)) },
    { title: 'Speakers', devices: devices.filter(isAirPlayTarget) },
  ].filter(section => section.devices.length > 0);
}

interface DevicePickerProps {
  devices: AppleTVDeviceInfo[];
  onPick: (device: AppleTVDeviceInfo) => void;
  busyId?: string | null;
  labelFor?: (device: AppleTVDeviceInfo) => string;
}

/** Discovered devices. Ones the app can't drive stay listed, marked and untappable. */
export function DevicePicker({ devices, onPick, busyId = null, labelFor = d => d.name }: DevicePickerProps) {
  return (
    <>
      {deviceSections(devices).map(section => (
        <View key={section.title} style={styles.section}>
          <Text accessibilityRole="header" style={styles.header}>{section.title}</Text>
          {section.devices.map(device => {
            const supported = isControllable(device);
            const content = (
              <>
                <DeviceIcon kind={deviceKind(device)} size={22} color={supported ? COLORS.icon : COLORS.iconSecondary} />
                <View style={styles.copy}>
                  <Text numberOfLines={1} style={styles.name}>{device.name}</Text>
                  <Text numberOfLines={1} style={styles.kind}>{kindLabel(device)}</Text>
                </View>
                {busyId === device.id ? <ActivityIndicator color={COLORS.icon} /> : null}
                {supported ? null : <Text style={styles.badge}>Not supported yet</Text>}
              </>
            );
            return supported ? (
              <PressableScale
                key={device.id}
                accessibilityLabel={labelFor(device)}
                disabled={busyId != null}
                style={styles.row}
                onPress={() => onPick(device)}
              >
                {content}
              </PressableScale>
            ) : (
              <View
                key={device.id}
                accessible
                accessibilityLabel={`${device.name}, ${kindLabel(device)}, can't be controlled yet`}
                style={[styles.row, styles.unsupported]}
              >
                {content}
              </View>
            );
          })}
        </View>
      ))}
    </>
  );
}

/**
 * What tapping a discovered device does. Returns 'pin' when the caller has to
 * ask for the pairing code. `alive` stops a late speaker fallback from starting
 * a pairing nobody can see.
 */
export async function connectOrPair(
  commands: typeof appleTV,
  device: AppleTVDeviceInfo,
  paired: boolean,
  alive: () => boolean,
): Promise<'connected' | 'pin'> {
  if (paired || device.paired || deviceKind(device) === 'roku') {
    await commands.connect(device.id);
    return 'connected';
  }
  if (isAirPlayTarget(device)) {
    // HomePods usually accept a PIN-less (transient) AirPlay connection; fall back to PIN pairing.
    try {
      await commands.connect(device.id);
      return 'connected';
    } catch (error) {
      if (isNetworkCode(errorCode(error)) || !alive()) throw error;
    }
  }
  await commands.startPairing(device.id);
  return 'pin';
}

const styles = StyleSheet.create({
  section: { width: '100%', gap: 10 },
  header: {
    color: COLORS.iconSecondary,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginLeft: 4,
    marginTop: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 16,
    backgroundColor: COLORS.controlFill,
    width: '100%',
  },
  unsupported: { backgroundColor: COLORS.cardFill, opacity: 0.85 },
  copy: { flex: 1 },
  name: { color: COLORS.icon, fontSize: 16 },
  kind: { color: COLORS.textSecondary, fontSize: 12.5, marginTop: 2 },
  badge: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '600' },
});
