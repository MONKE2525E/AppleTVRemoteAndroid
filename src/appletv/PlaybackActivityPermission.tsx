import { useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet } from 'react-native';
import NativeAppSettings from '../specs/NativeAppSettings';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Text } from '../ui/Text';
import { getPermissionStatus, requestPermission } from './permissions';
import { useAppleTV } from './useAppleTV';

const ANSWERED_KEY = 'playback_notification_requested';

export function markNotificationsAnswered(): void {
  NativeAppSettings.setPreference(ANSWERED_KEY, 'true');
}

/** Explain once, when playback first needs an activity, then let Android ask. */
export function PlaybackActivityPermission() {
  const { playback } = useAppleTV();
  const [explaining, setExplaining] = useState(false);
  const playing = playback?.playbackState === 'playing';
  useEffect(() => {
    if (!playing || Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
    let cancelled = false;
    const check = async () => {
      if (AppState.currentState !== 'active') return;
      if (await getPermissionStatus('notifications') === 'granted') return;
      if (await NativeAppSettings.getPreference(ANSWERED_KEY) === 'true') return;
      if (!cancelled) setExplaining(true);
    };
    void check().catch(() => {});
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void check().catch(() => {});
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [playing]);

  const answer = (allow: boolean) => {
    markNotificationsAnswered();
    setExplaining(false);
    if (allow) void requestPermission('notifications');
  };

  if (!explaining) return null;
  return (
    <Dialog
      visible
      onClose={() => answer(false)}
      icon="notifications"
      title="Playback controls"
      actions={
        <>
          <Button label="Not now" onPress={() => answer(false)} style={styles.action} />
          <Button label="Allow" accessibilityLabel="Allow notifications" kind="filled" onPress={() => answer(true)} style={styles.action} />
        </>
      }
    >
      <Text color="onSurfaceVariant" style={styles.text}>Allow notifications to control what is playing from your lock screen and notification shade.</Text>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  action: { flex: 1 },
  text: { textAlign: 'center' },
});
