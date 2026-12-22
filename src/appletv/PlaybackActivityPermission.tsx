import { useEffect, useState } from 'react';
import { AppState, Modal, Platform, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { COLORS } from '../animations/constants';
import { Button, Explainer } from '../onboarding/Explainer';
import NativeAppSettings from '../specs/NativeAppSettings';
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
    <Modal visible animationType="fade" onRequestClose={() => answer(false)}>
      <GestureHandlerRootView style={styles.root}>
        <View style={styles.root}>
          <Explainer title="Playback controls" body="Allow notifications to control what is playing from your lock screen and notification shade.">
            <Button label="Allow notifications" onPress={() => answer(true)} />
            <Button label="Not now" plain onPress={() => answer(false)} />
          </Explainer>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.background },
});
