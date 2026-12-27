import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useColors } from '../theme/theme';
import { Text } from '../ui/Text';
import { Appear } from './Appear';

interface GuideProps {
  stage: ReactNode;
  /** A new value brings the next words in. The stage stays. */
  step: string;
  title: string;
  body: string;
  /** Which lesson of how many, for the tour. */
  progress?: { at: number; of: number };
  /** Side by side, for a phone on its side. */
  row?: boolean;
  children: ReactNode;
}

/** The mascot over what it says, then the actions. The stage doesn't scroll, so a swipe on it is always the swipe pad's. */
export function Guide({ stage, step, title, body, progress, row, children }: GuideProps) {
  return (
    <View style={[styles.guide, row && styles.row]}>
      <View style={[styles.stage, row && styles.low]}>{stage}</View>
      {/* Turning the phone makes new words, which would otherwise keep the width they had. */}
      <GuideWords key={row ? 'beside' : 'below'} step={step} title={title} body={body} progress={progress} centred={row} style={row ? styles.half : styles.below}>{children}</GuideWords>
    </View>
  );
}

export function GuideWords({ step, title, body, progress, centred, style, children }: Omit<GuideProps, 'stage' | 'row'> & { centred?: boolean; style?: object }) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  // The view stays from step to step, and with large text it may have been scrolled to its buttons.
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [step]);
  return (
    <ScrollView ref={scroll} style={style} showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
      <View style={[styles.words, centred && styles.centred]} accessibilityLiveRegion="polite">
        <Appear id={step}>
          <Text variant="display" accessibilityRole="header">{title}</Text>
        </Appear>
        <Appear id={body}>
          <Text color="onSurfaceVariant" style={styles.body}>{body}</Text>
        </Appear>
      </View>
      {progress ? <Pips {...progress} /> : null}
      <View style={[styles.actions, !progress && styles.tall]}>{children}</View>
    </ScrollView>
  );
}

function Pips({ at, of }: { at: number; of: number }) {
  return (
    <View accessible accessibilityLabel={`${at} of ${of} done`} style={styles.pips}>
      {Array.from({ length: of }, (_, index) => <Pip key={index} on={index < at} />)}
    </View>
  );
}

function Pip({ on }: { on: boolean }) {
  const colors = useColors();
  return <View style={[styles.pip, { backgroundColor: on ? colors.primary : colors.surfaceContainerHighest }]} />;
}

const styles = StyleSheet.create({
  guide: { flex: 1, paddingTop: 8, paddingBottom: 12, paddingHorizontal: 16, gap: 24 },
  row: { flexDirection: 'row' },
  stage: { flex: 1, minHeight: 180 },
  low: { minHeight: 0 },
  half: { flex: 1 },
  below: { flexGrow: 0, flexShrink: 1 },
  content: { flexGrow: 1, gap: 24 },
  // Two lines of each, so the stage keeps its size from step to step.
  centred: { justifyContent: 'center', minHeight: 0 },
  words: { flexGrow: 1, minHeight: 140, paddingHorizontal: 8, gap: 10 },
  body: { fontSize: 17, lineHeight: 25 },
  // As tall as the button it stands in for, less the gap.
  pips: { height: 40, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
  pip: { flex: 1, height: 6, borderRadius: 3 },
  actions: { gap: 8 },
  // Two buttons, even where there is one.
  tall: { minHeight: 120, justifyContent: 'flex-end' },
});
