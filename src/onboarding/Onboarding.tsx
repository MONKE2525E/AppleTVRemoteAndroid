import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Linking, Platform, StyleSheet, View } from 'react-native';
import { useAdaptiveLayout } from '../adaptive/useAdaptiveLayout';
import { setAnalyticsEnabled } from '../analytics/analytics';
import { markNotificationsAnswered } from '../appletv/PlaybackActivityPermission';
import { requestPermission } from '../appletv/permissions';
import { useMascot } from '../mascot/useMascot';
import { useStyles, type Colors } from '../theme/theme';
import { Guide, GuideWords } from '../tour/Guide';
import { LESSONS, useLessons } from '../tour/lessons';
import { Stage } from '../tour/Stage';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Text } from '../ui/Text';
import { Explainer } from './Explainer';
import { PRIVACY_URL, TERMS_URL } from './links';
import { completeOnboarding } from './state';

type Step = 'welcome' | 'tour' | 'nearby' | 'notifications' | 'analytics' | 'ready';

function stepsFor(flow: 'full' | 'analytics'): Step[] {
  if (flow === 'analytics') return ['analytics'];
  // Nearby devices and notifications only have prompts from Android 13.
  const prompts = Platform.OS === 'android' && Number(Platform.Version) >= 33;
  return prompts ? ['welcome', 'tour', 'nearby', 'notifications', 'analytics', 'ready'] : ['welcome', 'tour', 'analytics', 'ready'];
}

/** What the mascot says. It stays out of the analytics question, so that nobody shares to please it. */
const WORDS = {
  welcome: { title: "Hi, I'm your new remote", body: 'I work with the TVs and speakers on your Wi-Fi. Want to see how?' },
  nearby: { title: 'Let me find your TV', body: 'Android will ask if I can look for devices on your Wi-Fi.' },
  notifications: { title: 'Keep me on your lock screen', body: "I'll show playback buttons while something plays, and tell you about app updates." },
  ready: { title: "That's it, we're ready", body: 'Pick your TV next. If you like buttons better than swiping, you can switch in Settings.' },
};

const SHARED = ['Crashes and errors', 'A few actions, like the type of device you connect to'];
const KEPT = ['No device names or addresses', 'Nothing you type or watch'];

export function Onboarding({ flow, onDone }: { flow: 'full' | 'analytics'; onDone: () => void }) {
  const styles = useStyles(makeStyles);
  const { kind, main, side } = useAdaptiveLayout();
  const mascot = useMascot();
  const [steps] = useState(() => stepsFor(flow));
  const [index, setIndex] = useState(0);
  const busy = useRef(false);
  const step = steps[index];
  /** Where setup really is, before React has drawn it. */
  const position = useRef(0);
  /** Each step is left once: a second tap, or a lesson that ends just as its tour is skipped, does nothing. */
  const go = useCallback((from: number, to: number) => {
    if (position.current !== from) return false;
    position.current = to;
    setIndex(to);
    return true;
  }, []);

  useEffect(() => {
    // Back on the first step leaves the app, which answers nothing.
    if (index === 0) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // By the last step everything has been answered.
      if (step === 'ready') onDone();
      else go(index, index - 1);
      return true;
    });
    return () => subscription.remove();
  }, [index, step, onDone, go]);

  const next = useCallback(() => { go(index, index + 1); }, [go, index]);
  const { lesson, index: at, done, practice } = useLessons(mascot, step === 'tour', next);

  useEffect(() => {
    if (step === 'nearby') mascot.search();
    else if (step === 'notifications') mascot.look(0.8, -0.6);
    else mascot.rest();
    if (step === 'welcome' || step === 'ready') mascot.cheer(500);
  }, [step, mascot]);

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
    const last = index === steps.length - 1;
    if (!last && !go(index, index + 1)) return;
    setAnalyticsEnabled(share);
    completeOnboarding();
    if (last) onDone();
  };

  if (step !== 'analytics') {
    const { title, body } = step === 'tour' ? { title: lesson.title, body: done ? lesson.done : lesson.body } : WORDS[step];
    const stage = (
      <Stage
        mascot={mascot}
        badge={step === 'nearby' ? 'wifi_find' : step === 'notifications' ? 'notifications' : undefined}
        practice={step === 'tour' ? practice : undefined}
        hint={step === 'tour' ? lesson.id : undefined}
        hinting={!done}
      />
    );
    const words = {
      step: step === 'tour' ? lesson.id : step,
      title,
      body,
      progress: step === 'tour' ? { at: at + (done ? 1 : 0), of: LESSONS.length } : undefined,
      children: step === 'welcome' ? (
        <>
          <Button label="Show me around" kind="filled" onPress={next} />
          <Button label="Skip the tour" onPress={() => { go(index, index + 2); }} />
        </>
      ) : step === 'tour' ? (
        <Button label="Skip the tour" onPress={next} />
      ) : step === 'ready' ? (
        <Button label="Find my TV" kind="filled" onPress={onDone} />
      ) : (
        <>
          <Button label="Allow" kind="filled" onPress={() => void ask(step)} />
          <Button label="Not now" onPress={skip} />
        </>
      ),
    };
    const place = (rect: typeof main) => [styles.area, { left: rect.x, top: rect.y, width: rect.width, height: rect.height }];
    return (
      <View style={styles.root}>
        {side ? (
          <>
            <View style={[place(side), styles.inset]}>{stage}</View>
            <View style={[place(main), styles.inset]}><GuideWords {...words} centred style={styles.flex} /></View>
          </>
        ) : (
          <View style={place(main)}><Guide {...words} stage={stage} row={kind === 'short'} /></View>
        )}
      </View>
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
  root: { flex: 1, backgroundColor: c.page },
  area: { position: 'absolute' },
  inset: { paddingTop: 8, paddingBottom: 12, paddingHorizontal: 16 },
  flex: { flex: 1 },
  sees: { alignSelf: 'stretch', paddingHorizontal: 20, gap: 18 },
  see: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  line: { flex: 1 },
  pair: { flexDirection: 'row', gap: 8 },
  half: { flex: 1 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
});
