import { StyleSheet, View } from 'react-native';
import { failureMessage } from '../appletv/deviceKinds';
import { useStyles, type Colors } from '../theme/theme';
import { Button } from '../ui/Button';
import { Text } from '../ui/Text';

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
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.wrap}>
      <Text color="onSurfaceVariant" style={styles.lead}>{failureMessage(code, null)}</Text>
      {STEPS.map((step, index) => (
        <View key={step} style={styles.step}>
          <View style={styles.number}><Text variant="section">{index + 1}</Text></View>
          <Text variant="small" style={styles.text}>{step}</Text>
        </View>
      ))}
      <Button label="Try again" kind="filled" busy={busy} onPress={onRetry} style={styles.retry} />
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  wrap: { alignSelf: 'stretch', gap: 14 },
  lead: { textAlign: 'center' },
  step: { flexDirection: 'row', gap: 12 },
  number: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surfaceContainerHighest },
  text: { flex: 1 },
  retry: { alignSelf: 'center', marginTop: 6 },
});
