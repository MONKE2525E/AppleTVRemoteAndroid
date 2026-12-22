import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { triggerHaptic } from '../haptics/haptics';
import NativeGyro from '../specs/NativeGyro';
import { useStyles, type Colors } from '../theme/theme';
import { Button } from '../ui/Button';
import { PageHeader } from '../ui/Page';
import { Text } from '../ui/Text';
import { plan, type Hand } from './takes';

const SHORTEST_MS = 500;

/** Prototype: asks for one movement at a time and saves what the sensors saw while the pad was held. */
export function RecorderPanel({ onBack }: { onBack: () => void }) {
  const styles = useStyles(makeStyles);
  const [hand, setHand] = useState<Hand | null>(null);
  /** Names of saved takes, oldest first. */
  const [done, setDone] = useState<readonly string[] | null>(null);
  const [holding, setHolding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const startedAt = useRef(0);
  const plans = useMemo(() => ({ right: plan('right'), left: plan('left') }), []);

  useEffect(() => {
    NativeGyro.start(true);
    NativeGyro.listTakes().then(names => {
      const saved = new Set(names);
      setDone([...plans.right, ...plans.left].map(take => take.name).filter(name => saved.has(name)));
    }, error => {
      setDone([]);
      setNote(`Could not read saved takes: ${(error as Error).message}`);
    });
    return () => NativeGyro.stop();
  }, [plans]);

  const count = (which: Hand) => plans[which].filter(take => done?.includes(take.name)).length;
  const last = hand ? done?.filter(name => name.startsWith(hand)).at(-1) : undefined;
  const take = hand && done ? plans[hand].find(({ name }) => !done.includes(name)) : undefined;

  const press = () => {
    if (!take || saving) return;
    startedAt.current = Date.now();
    NativeGyro.begin();
    setHolding(true);
    setNote(null);
    triggerHaptic('light');
  };
  const cancel = (why: string) => {
    NativeGyro.discard();
    setHolding(false);
    setNote(why);
  };
  const release = async () => {
    if (!holding || !take || !hand) return;
    const ms = Date.now() - startedAt.current;
    if (ms < SHORTEST_MS) return cancel('That was too short. Do it again.');
    setHolding(false);
    setSaving(true);
    try {
      const samples = await NativeGyro.save(take.name, JSON.stringify({ hand, label: take.label, ms, at: new Date().toISOString() }));
      if (samples < 10) {
        NativeGyro.remove(take.name);
        setNote('The motion sensor sent nothing. Do it again.');
      } else setDone(current => [...(current ?? []), take.name]);
    } catch (error) {
      setNote(`Could not save: ${(error as Error).message}`);
    } finally {
      setSaving(false);
    }
  };
  const redo = () => {
    if (!last) return;
    NativeGyro.remove(last);
    setDone(current => (current ?? []).filter(name => name !== last));
    setNote(null);
  };

  if (!hand) {
    return (
      <View style={styles.page}>
        <PageHeader title="Record movements" onBack={onBack} />
        <View style={styles.body}>
          <Text>Hold the phone roughly flat, pointed at the TV. Put your thumb on the pad, do the movement, come back, then let go.</Text>
          <Text color="onSurfaceVariant">You can stop and continue later.</Text>
          {(['right', 'left'] as const).map(which => (
            <Button key={which} kind="filled" disabled={!done} label={`${which === 'right' ? 'Right' : 'Left'} hand, ${count(which)} of ${plans[which].length} done`} onPress={() => { setNote(null); setHand(which); }} />
          ))}
          {note ? <Text color="error">{note}</Text> : null}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.page}>
      <PageHeader title={`${hand === 'right' ? 'Right' : 'Left'} hand`} onBack={() => setHand(null)} trailing={<Text variant="label">{`${count(hand)} of ${plans[hand].length}`}</Text>} />
      <View style={styles.prompt}>
        <Text variant="display">{take ? take.title : 'All done'}</Text>
        <Text color={note ? 'error' : 'onSurfaceVariant'}>{note ?? (take ? take.detail : 'This hand is finished.')}</Text>
      </View>
      {take ? (
        <View
          accessible
          accessibilityLabel="Hold to record"
          onStartShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={press}
          onResponderRelease={() => void release()}
          onResponderTerminate={() => cancel('The touch was interrupted. Do it again.')}
          style={[styles.pad, holding ? styles.padOn : null]}
        >
          <Text variant="headline" color={holding ? 'onPrimary' : 'onSurfaceVariant'}>{holding ? 'Recording' : 'Hold here'}</Text>
        </View>
      ) : <View style={styles.page} />}
      <Button label="Redo last one" disabled={!last || holding || saving} onPress={redo} style={styles.redo} />
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  page: { flex: 1 },
  body: { padding: 16, gap: 16 },
  prompt: { minHeight: 116, paddingHorizontal: 16, gap: 8 },
  pad: { flex: 1, marginHorizontal: 16, borderRadius: 36, backgroundColor: c.surfaceContainerHigh, alignItems: 'center', justifyContent: 'center' },
  padOn: { backgroundColor: c.primary },
  redo: { margin: 16 },
});
