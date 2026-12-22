import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { COLORS } from '../animations/constants';
import { glassButton } from '../components/glassButton';
import { PressableScale } from '../components/PressableScale';

/** One explanation with its actions below. Scrolls when text is large or the screen is short. */
export function Explainer({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <View style={styles.column}>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        <Text style={styles.body}>{body}</Text>
        {children}
      </View>
    </ScrollView>
  );
}

export function Button({ label, onPress, plain }: { label: string; onPress: () => void; plain?: boolean }) {
  return (
    <PressableScale accessibilityLabel={label} onPress={onPress} style={plain ? styles.plain : styles.button}>
      <Text style={[styles.label, plain && styles.plainLabel]}>{label}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, alignSelf: 'stretch' },
  content: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  column: { alignSelf: 'stretch', width: '100%', maxWidth: 440, marginHorizontal: 'auto', gap: 14 },
  title: { color: COLORS.icon, fontSize: 28, fontWeight: '700' },
  body: { color: COLORS.textSecondary, fontSize: 17, lineHeight: 24, marginBottom: 10 },
  button: { ...glassButton, minHeight: 52, borderRadius: 26, paddingVertical: 12, paddingHorizontal: 20 },
  plain: { minHeight: 48, paddingVertical: 10 },
  label: { color: COLORS.icon, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  plainLabel: { color: COLORS.accent },
});
