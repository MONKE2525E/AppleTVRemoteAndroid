import { useEffect, useRef, useState } from 'react';
import { BackHandler, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { setAnalyticsEnabled } from '../analytics/analytics';
import { COLORS } from '../animations/constants';
import { markNotificationsAnswered } from '../appletv/PlaybackActivityPermission';
import { requestPermission } from '../appletv/permissions';
import { PressableScale } from '../components/PressableScale';
import { Checkmark } from '../settings/SettingsParts';
import { Button, Explainer } from './Explainer';
import { PRIVACY_URL, TERMS_URL } from './links';
import { completeOnboarding } from './state';

type Step = 'welcome' | 'nearby' | 'notifications' | 'analytics';

function stepsFor(flow: 'full' | 'analytics'): Step[] {
  if (flow === 'analytics') return ['analytics'];
  // Nearby devices and notifications only have prompts from Android 13.
  const prompts = Platform.OS === 'android' && Number(Platform.Version) >= 33;
  return prompts ? ['welcome', 'nearby', 'notifications', 'analytics'] : ['welcome', 'analytics'];
}

const CHOICES = [
  { share: false, label: "Don't share" },
  { share: true, label: 'Share analytics and crash reports' },
];

export function Onboarding({ flow, onDone }: { flow: 'full' | 'analytics'; onDone: () => void }) {
  const [steps] = useState(() => stepsFor(flow));
  const [index, setIndex] = useState(0);
  const [share, setShare] = useState(false);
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

  const finish = () => {
    setAnalyticsEnabled(share);
    completeOnboarding();
    onDone();
  };

  return (
    <SafeAreaView style={styles.root}>
      {step === 'welcome' && (
        <Explainer title="TV Remote" body="Control the TVs and speakers on your Wi-Fi from your phone.">
          <Button label="Continue" onPress={next} />
        </Explainer>
      )}
      {step === 'nearby' && (
        <Explainer
          title="Find your devices"
          body="To find TVs and speakers on your Wi-Fi, Android needs you to allow access to nearby devices."
        >
          <Button label="Allow nearby devices" onPress={() => void ask('nearby')} />
        </Explainer>
      )}
      {step === 'notifications' && (
        <Explainer
          title="Notifications"
          body="Optional. They show playback controls while something is playing and tell you about new app versions."
        >
          <Button label="Allow notifications" onPress={() => void ask('notifications')} />
          <Button label="Not now" plain onPress={() => { markNotificationsAnswered(); next(); }} />
        </Explainer>
      )}
      {step === 'analytics' && (
        <Explainer
          title="Share analytics?"
          body="If you share, PostHog receives crashes, errors and a few actions (such as the type of device you connect to) with a random ID, the app version and the Android version. Device names and network addresses are removed. You can change this in Settings."
        >
          <View style={styles.choices} accessibilityRole="radiogroup">
            {CHOICES.map(choice => (
              <PressableScale
                key={choice.label}
                accessibilityLabel={choice.label}
                accessibilityRole="radio"
                selected={share === choice.share}
                onPress={() => setShare(choice.share)}
                style={styles.choice}
              >
                <Text style={styles.choiceLabel}>{choice.label}</Text>
                <View style={styles.check}>{share === choice.share ? <Checkmark /> : null}</View>
              </PressableScale>
            ))}
          </View>
          <Button label="Continue" onPress={finish} />
          <Button label="PostHog privacy policy" plain onPress={() => void Linking.openURL(PRIVACY_URL)} />
          <Button label="PostHog terms" plain onPress={() => void Linking.openURL(TERMS_URL)} />
        </Explainer>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.background },
  choices: { borderRadius: 12, backgroundColor: COLORS.cardFill, overflow: 'hidden' },
  choice: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 56, paddingVertical: 12, paddingHorizontal: 16 },
  choiceLabel: { flex: 1, color: COLORS.icon, fontSize: 16 },
  check: { width: 20 },
});
