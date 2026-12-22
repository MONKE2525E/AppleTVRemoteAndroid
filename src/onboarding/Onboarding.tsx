import { useEffect, useRef, useState } from 'react';
import { BackHandler, Linking, Platform, StyleSheet, View } from 'react-native';
import { useAdaptiveLayout } from '../adaptive/useAdaptiveLayout';
import { setAnalyticsEnabled } from '../analytics/analytics';
import { markNotificationsAnswered } from '../appletv/PlaybackActivityPermission';
import { requestPermission } from '../appletv/permissions';
import { useStyles, type Colors } from '../theme/theme';
import { Button } from '../ui/Button';
import { Icon, type IconName } from '../ui/Icon';
import { Text } from '../ui/Text';
import { Explainer } from './Explainer';
import { PRIVACY_URL, TERMS_URL } from './links';
import { completeOnboarding } from './state';

type Step = 'welcome' | 'nearby' | 'notifications' | 'analytics';

function stepsFor(flow: 'full' | 'analytics'): Step[] {
  if (flow === 'analytics') return ['analytics'];
  // Nearby devices and notifications only have prompts from Android 13.
  const prompts = Platform.OS === 'android' && Number(Platform.Version) >= 33;
  return prompts ? ['welcome', 'nearby', 'notifications', 'analytics'] : ['welcome', 'analytics'];
}

const SHARED = ['Crashes and errors', 'A few actions, like the type of device you connect to'];
const KEPT = ['No device names or addresses', 'Nothing you type or watch'];

export function Onboarding({ flow, onDone }: { flow: 'full' | 'analytics'; onDone: () => void }) {
  const styles = useStyles(makeStyles);
  const { main } = useAdaptiveLayout();
  const [steps] = useState(() => stepsFor(flow));
  const [index, setIndex] = useState(0);
  const busy = useRef(false);
  const step = steps[index];

  useEffect(() => {
    // Back on the first step leaves the app, which answers nothing.
    if (index === 0) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setIndex(index - 1);
      return true;
    });
    return () => subscription.remove();
  }, [index]);

  const next = () => setIndex(index + 1);

  const ask = async (id: 'nearby' | 'notifications') => {
    if (busy.current) return;
    busy.current = true;
    try {
      await requestPermission(id);
      if (id === 'notifications') markNotificationsAnswered();
    } finally {
      busy.current = false;
      // Denied or not, setup carries on.
      next();
    }
  };

  const skip = () => {
    if (busy.current) return;
    if (step === 'notifications') markNotificationsAnswered();
    next();
  };

  const finish = (share: boolean) => {
    setAnalyticsEnabled(share);
    completeOnboarding();
    onDone();
  };

  const circle = (icon: IconName) => (
    <View style={[styles.circle, styles.circleLarge]}><Icon name={icon} size={68} color="onPrimaryContainer" /></View>
  );

  if (step === 'welcome') {
    // The three circles are 336dp wide at full size.
    const scale = Math.min(1, (main.width - 48) / 336);
    const round = (icon: IconName, size: number, iconSize: number, accent?: boolean) => (
      <View style={[styles.circle, !accent && styles.circlePlain, { width: size * scale, height: size * scale, borderRadius: (size * scale) / 2 }]}>
        <Icon name={icon} size={iconSize * scale} color={accent ? 'onPrimaryContainer' : 'onSurface'} />
      </View>
    );
    return (
      <Explainer
        step={step}
        title="TV Remote"
        body="Control the TVs and speakers on your Wi-Fi."
        art={<View style={styles.trio}>{round('tv', 88, 40)}{round('settings_remote', 132, 60, true)}{round('speaker', 88, 40)}</View>}
      >
        <Button label="Get started" kind="filled" onPress={next} />
      </Explainer>
    );
  }
  if (step === 'nearby') {
    return (
      <Explainer step={step} title="Find your TVs" body="Android asks before an app can look for devices on your Wi-Fi." art={circle('wifi_find')}>
        <Button label="Allow" kind="filled" onPress={() => void ask('nearby')} />
        <Button label="Not now" onPress={skip} />
      </Explainer>
    );
  }
  if (step === 'notifications') {
    return (
      <Explainer
        step={step}
        title="Control from the lock screen"
        body="Notifications show playback buttons while something is playing. They also tell you about app updates."
        art={circle('notifications')}
      >
        <Button label="Allow" kind="filled" onPress={() => void ask('notifications')} />
        <Button label="Not now" onPress={skip} />
      </Explainer>
    );
  }
  return (
    <Explainer
      step={step}
      title="Share usage and crashes?"
      body="It helps fix bugs. If you share, PostHog receives this with a random ID, the app version and the Android version. Device names and network addresses are removed. You can change this in Settings."
      art={
        <View style={styles.sees}>
          {SHARED.map(line => (
            <View key={line} style={styles.see}><Icon name="check" color="primary" /><Text style={styles.line}>{line}</Text></View>
          ))}
          {KEPT.map(line => (
            <View key={line} style={styles.see}><Icon name="close" color="onSurfaceVariant" /><Text style={styles.line}>{line}</Text></View>
          ))}
        </View>
      }
    >
      {/* Neither answer is preselected or louder than the other. */}
      <View style={styles.pair}>
        <Button label="Don't share" onPress={() => finish(false)} style={styles.half} />
        <Button label="Share" onPress={() => finish(true)} style={styles.half} />
      </View>
      <View style={styles.links}>
        <Button label="Privacy policy" kind="text" small accessibilityLabel="PostHog privacy policy" onPress={() => void Linking.openURL(PRIVACY_URL)} />
        <Button label="Terms" kind="text" small accessibilityLabel="PostHog terms" onPress={() => void Linking.openURL(TERMS_URL)} />
      </View>
    </Explainer>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  trio: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  circle: { alignItems: 'center', justifyContent: 'center', backgroundColor: c.primaryContainer },
  circlePlain: { backgroundColor: c.surfaceContainerHigh },
  circleLarge: { width: 148, height: 148, borderRadius: 74 },
  sees: { alignSelf: 'stretch', paddingHorizontal: 20, gap: 18 },
  see: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  line: { flex: 1 },
  pair: { flexDirection: 'row', gap: 8 },
  half: { flex: 1 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
});
