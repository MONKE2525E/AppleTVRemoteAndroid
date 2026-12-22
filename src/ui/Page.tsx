import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { RoundButton } from './Button';
import { Text } from './Text';

/** 64dp title bar. Without `onBack` the title sits at the page margin. */
export function PageHeader({ title, onBack, trailing }: { title: string; onBack?: () => void; trailing?: ReactNode }) {
  return (
    <View style={styles.header}>
      {onBack ? <RoundButton icon="arrow_back" accessibilityLabel="Back" size={48} fill={null} onPress={onBack} /> : <View style={styles.inset} />}
      <Text variant="title" accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text>
      {trailing}
    </View>
  );
}

/** A scrolling screen of Sections. Fills whatever it is placed in: the whole phone, or one side of a foldable. */
export function Page({ title, onBack, trailing, children }: { title: string; onBack?: () => void; trailing?: ReactNode; children: ReactNode }) {
  return (
    <View style={styles.page}>
      <PageHeader title={title} onBack={onBack} trailing={trailing} />
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {/* The first section sits right under the title. */}
        <View style={styles.pull}>{children}</View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: { height: 64, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 16 },
  inset: { width: 0 },
  title: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 32 },
  pull: { marginTop: -20 },
});
