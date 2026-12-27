import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useMascot } from '../mascot/useMascot';
import { Button } from '../ui/Button';
import { PageHeader } from '../ui/Page';
import { Guide } from './Guide';
import { LESSONS, useLessons } from './lessons';
import { Stage } from './Stage';

/** Below this there is no room for the words under the stage. */
const LOW = 480;

/** The tour again, from Settings. */
export function TourPanel({ onBack }: { onBack: () => void }) {
  const mascot = useMascot();
  // Half of a foldable can be as low as a phone on its side, so this goes by the panel's own size.
  const [row, setRow] = useState<boolean>();
  const left = useRef(false);
  /** Once, or Close at the end of the last lesson would close Settings too. */
  const leave = useCallback(() => {
    if (left.current) return;
    left.current = true;
    onBack();
  }, [onBack]);
  const { lesson, index, done, practice } = useLessons(mascot, true, leave);
  return (
    <View style={styles.panel} onLayout={({ nativeEvent: { layout } }) => setRow(layout.height < LOW && layout.width > layout.height)}>
      <PageHeader title="Swipe pad" onBack={leave} />
      {row === undefined ? null : <Guide
        row={row}
        stage={<Stage mascot={mascot} practice={practice} hint={lesson.id} hinting={!done} />}
        step={lesson.id}
        title={lesson.title}
        body={done ? lesson.done : lesson.body}
        progress={{ at: index + (done ? 1 : 0), of: LESSONS.length }}
      >
        <Button label="Close" onPress={leave} />
      </Guide>}
    </View>
  );
}

const styles = StyleSheet.create({ panel: { flex: 1 } });
