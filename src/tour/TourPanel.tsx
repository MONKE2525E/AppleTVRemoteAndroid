import { StyleSheet, View } from 'react-native';
import { useAdaptiveLayout } from '../adaptive/useAdaptiveLayout';
import { useMascot } from '../mascot/useMascot';
import { Button } from '../ui/Button';
import { PageHeader } from '../ui/Page';
import { Guide } from './Guide';
import { LESSONS, useLessons } from './lessons';
import { Stage } from './Stage';

/** The tour again, from Settings. */
export function TourPanel({ onBack }: { onBack: () => void }) {
  const mascot = useMascot();
  const { kind } = useAdaptiveLayout();
  const { lesson, index, done, practice } = useLessons(mascot, true, onBack);
  return (
    <View style={styles.panel}>
      <PageHeader title="Swipe pad" onBack={onBack} />
      <Guide
        row={kind === 'short'}
        stage={<Stage mascot={mascot} practice={practice} hint={lesson.id} hinting={!done} />}
        step={lesson.id}
        title={lesson.title}
        body={done ? lesson.done : lesson.body}
        progress={{ at: index + (done ? 1 : 0), of: LESSONS.length }}
      >
        <Button label="Close" onPress={onBack} />
      </Guide>
    </View>
  );
}

const styles = StyleSheet.create({ panel: { flex: 1 } });
