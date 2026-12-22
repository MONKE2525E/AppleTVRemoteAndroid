import { StyleSheet, Text, View } from 'react-native';
import { COLORS } from '../animations/constants';
import { failureMessage } from '../appletv/deviceKinds';
import { PressableScale } from './PressableScale';

const STEPS = [
  'On your Roku, open Settings > System > Advanced system settings.',
  'Open Control by mobile apps > Network access.',
  'Choose Default or Permissive. Newer versions may show Enabled.',
];

interface RokuControlGuideProps {
  code: 'ROKU_CONTROL_DISABLED' | 'ROKU_CONTROL_LIMITED';
  busy?: boolean;
  onRetry: () => void;
}

export function RokuControlGuide({ code, busy = false, onRetry }: RokuControlGuideProps) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.lead}>{failureMessage(code, null)}</Text>
      {STEPS.map((step, index) => (
        <View key={step} style={styles.step}>
          <Text style={styles.number}>{index + 1}.</Text>
          <Text style={styles.text}>{step}</Text>
        </View>
      ))}
      <PressableScale accessibilityLabel="Try again" disabled={busy} style={styles.retry} onPress={onRetry}>
        <Text style={styles.retryLabel}>{busy ? 'Retrying…' : 'Try again'}</Text>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', gap: 10 },
  lead: { color: COLORS.icon, fontSize: 15, textAlign: 'center' },
  step: { flexDirection: 'row', gap: 8 },
  number: { color: COLORS.textSecondary, fontSize: 14, width: 18 },
  text: { flex: 1, color: COLORS.icon, fontSize: 14 },
  retry: { alignSelf: 'center', backgroundColor: COLORS.icon, paddingHorizontal: 28, paddingVertical: 10, borderRadius: 20 },
  retryLabel: { color: COLORS.background, fontSize: 15, fontWeight: '600' },
});
