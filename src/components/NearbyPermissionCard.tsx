import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { getPermissionStatus, requestPermission, type PermissionStatus } from '../appletv/permissions';
import { useStyles, type Colors } from '../theme/theme';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Text } from '../ui/Text';

/** Shown in a picker while nearby-devices access is off. Nothing prompts until Allow is pressed. */
export function NearbyPermissionCard({ onGranted }: { onGranted: () => void }) {
  const styles = useStyles(makeStyles);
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
      <Icon name="wifi_find" color="onSurfaceVariant" />
      <Text style={styles.text}>Allow nearby devices to find your TV.</Text>
      <Button
        label="Allow"
        accessibilityLabel="Allow nearby devices"
        kind="filled"
        small
        onPress={async () => apply(await requestPermission('nearby'))}
      />
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', gap: 16, marginTop: 24, padding: 16, borderRadius: 20, backgroundColor: c.well },
  text: { flex: 1 },
});
