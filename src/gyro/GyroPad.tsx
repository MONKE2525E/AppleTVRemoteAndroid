import { useEffect, useRef, useState } from 'react';
import { AppState, DeviceEventEmitter, StyleSheet, View } from 'react-native';
import { appleTV } from '../appletv/client';
import { triggerHaptic } from '../haptics/haptics';
import { usePanel } from '../shell/panels';
import NativeGyro from '../specs/NativeGyro';
import { useStyles, type Colors } from '../theme/theme';
import { Text } from '../ui/Text';

const MOVEMENTS: Record<string, { label: string; send: () => void }> = {
  up: { label: 'Up', send: () => appleTV.pressButton('UP') },
  down: { label: 'Down', send: () => appleTV.pressButton('DOWN') },
  left: { label: 'Left', send: () => appleTV.pressButton('LEFT') },
  right: { label: 'Right', send: () => appleTV.pressButton('RIGHT') },
  twist: { label: 'Select', send: () => appleTV.pressButton('SELECT') },
  stand: { label: 'Play or pause', send: () => appleTV.playPause() },
};

/** Prototype: listens for phone movements while a thumb is down. */
export function GyroPad() {
  const styles = useStyles(makeStyles);
  const panel = usePanel();
  const [holding, setHolding] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  const [active, setActive] = useState(AppState.currentState !== 'background');
  // Read by the event, which can arrive just after the thumb lifts.
  const down = useRef(false);
  const ready = active && panel === null;

  const release = () => {
    down.current = false;
    NativeGyro.stopListening();
    setHolding(false);
  };

  useEffect(() => {
    const state = AppState.addEventListener('change', next => setActive(next === 'active'));
    const movement = DeviceEventEmitter.addListener('gyroMovement', (name: string) => {
      const found = MOVEMENTS[name];
      if (!down.current || !found) return;
      found.send();
      triggerHaptic('medium');
      setLast(found.label);
    });
    return () => {
      state.remove();
      movement.remove();
    };
  }, []);
  // The sensors stay warm while the pad shows, so a press listens at once.
  useEffect(() => {
    if (!ready) return;
    NativeGyro.start(false);
    return () => {
      down.current = false;
      setHolding(false);
      NativeGyro.stop();
    };
  }, [ready]);

  return (
    <View
      accessible
      accessibilityLabel="Hold and move the phone"
      onStartShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={() => {
        down.current = true;
        NativeGyro.listen();
        triggerHaptic('light');
        setLast(null);
        setHolding(true);
      }}
      onResponderRelease={release}
      onResponderTerminate={release}
      style={[styles.pad, holding ? styles.on : null]}
    >
      <Text variant="headline" color={holding ? 'onPrimaryContainer' : 'onSurfaceVariant'}>
        {last ?? (holding ? 'Listening' : 'Hold and move')}
      </Text>
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  pad: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: c.primaryContainer },
});
