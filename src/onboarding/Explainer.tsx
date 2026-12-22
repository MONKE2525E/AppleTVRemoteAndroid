import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useAdaptiveLayout } from '../adaptive/useAdaptiveLayout';
import { useStyles, type Colors } from '../theme/theme';
import { PAGE_IN } from '../ui/motion';
import { Text } from '../ui/Text';

interface ExplainerProps {
  /** A new value slides the next step in. */
  step: string;
  title: string;
  body: string;
  art: ReactNode;
  children: ReactNode;
}

/**
 * One step of setup: art, words, then actions. A foldable puts the art on one
 * half and the rest on the other, and a phone on its side uses two columns.
 */
export function Explainer({ step, title, body, art, children }: ExplainerProps) {
  const styles = useStyles(makeStyles);
  const { kind, main, side } = useAdaptiveLayout();
  const place = (rect: typeof main) => [styles.area, { left: rect.x, top: rect.y, width: rect.width, height: rect.height }];
  const well = <View style={styles.well}>{art}</View>;
  const words = (
    <View style={styles.words}>
      <Text variant="display" accessibilityRole="header">{title}</Text>
      <Text color="onSurfaceVariant" style={styles.body}>{body}</Text>
    </View>
  );
  const actions = <View style={styles.actions}>{children}</View>;
  const scroll = (content: ReactNode) => (
    <ScrollView style={styles.flex} showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>{content}</ScrollView>
  );

  return (
    <View style={styles.root}>
      <Animated.View key={step} entering={PAGE_IN} style={StyleSheet.absoluteFill}>
        {side ? (
          <>
            <View style={place(side)}>{scroll(well)}</View>
            <View style={place(main)}>{scroll(<><View style={styles.fill}>{words}</View>{actions}</>)}</View>
          </>
        ) : kind === 'short' ? (
          <View style={[place(main), styles.columns]}>
            <View style={styles.flex}>{scroll(well)}</View>
            <View style={styles.flex}>{scroll(<><View style={styles.fill}>{words}</View>{actions}</>)}</View>
          </View>
        ) : (
          <View style={place(main)}>{scroll(<>{well}{words}{actions}</>)}</View>
        )}
      </Animated.View>
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.page },
  area: { position: 'absolute' },
  columns: { flexDirection: 'row' },
  flex: { flex: 1 },
  content: { flexGrow: 1, paddingTop: 8, paddingBottom: 12, paddingHorizontal: 16, gap: 24 },
  well: { flexGrow: 1, minHeight: 180, paddingVertical: 24, borderRadius: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: c.well },
  fill: { flexGrow: 1, justifyContent: 'center' },
  words: { paddingHorizontal: 8, gap: 10 },
  body: { fontSize: 17, lineHeight: 25 },
  actions: { gap: 8 },
});
