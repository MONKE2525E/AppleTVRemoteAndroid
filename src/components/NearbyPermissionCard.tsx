import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { COLORS } from '../animations/constants';
import { getPermissionStatus, requestPermission, type PermissionStatus } from '../appletv/permissions';
import { PressableScale } from './PressableScale';

/** Shown in a picker while nearby-devices access is off. Nothing prompts until Allow is pressed. */
export function NearbyPermissionCard({ onGranted }: { onGranted: () => void }) {
  const [status, setStatus] = useState<PermissionStatus | null>(null);
  const previous = useRef<PermissionStatus | null>(null);
  const granted = useRef(onGranted);
  granted.current = onGranted;

  const apply = useRef((next: PermissionStatus) => {
    if (previous.current === 'denied' && next === 'granted') granted.current();
    previous.current = next;
    setStatus(next);
  }).current;

  useEffect(() => {
    let cancelled = false;
    const check = () => void getPermissionStatus('nearby').then(next => { if (!cancelled) apply(next); });
    check();
    // The grant can also happen on a system settings screen.
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [apply]);

  if (status !== 'denied') return null;
  return (
    <View style={styles.card}>
      <Text style={styles.text}>Allow nearby devices to find your TV.</Text>
      <PressableScale
        accessibilityLabel="Allow nearby devices"
        style={styles.allow}
        onPress={async () => apply(await requestPermission('nearby'))}
      >
        <Text style={styles.allowLabel}>Allow</Text>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    padding: 14,
    borderRadius: 16,
    backgroundColor: COLORS.controlFill,
  },
  text: { flex: 1, color: COLORS.icon, fontSize: 14 },
  allow: { backgroundColor: COLORS.icon, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 18 },
  allowLabel: { color: COLORS.background, fontSize: 14, fontWeight: '600' },
});
