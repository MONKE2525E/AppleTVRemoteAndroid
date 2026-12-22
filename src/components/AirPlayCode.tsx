import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';
import { appleTV } from '../appletv/client';
import { plainMessage } from '../appletv/deviceKinds';
import { useStyles, type Colors } from '../theme/theme';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import type { IconName } from '../ui/Icon';
import { FONT, Text } from '../ui/Text';

interface AirPlayCodeProps {
  visible: boolean;
  deviceId: string;
  icon: IconName;
  title: string;
  /** What to say above the field. */
  children: string;
  onClose: () => void;
  onPaired?: () => void;
}

/** Has the TV show its AirPlay code and takes it. This is a separate code from the remote's. */
export function AirPlayCode({ visible, deviceId, icon, title, children, onClose, onPaired }: AirPlayCodeProps) {
  const styles = useStyles(makeStyles);
  const [started, setStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  // An answer that comes after closing belongs to an attempt nobody is waiting for.
  const attempt = useRef(0);

  const start = async () => {
    const mine = ++attempt.current;
    setStarted(false);
    setPin('');
    setError(null);
    setBusy(true);
    try {
      await appleTV.startAirPlayPairing(deviceId);
      if (mine === attempt.current) setStarted(true);
    } catch (e) {
      if (mine === attempt.current) setError(plainMessage(e, 'Could not ask the TV for a code.'));
    } finally {
      if (mine === attempt.current) setBusy(false);
    }
  };
  const submit = async () => {
    const mine = attempt.current;
    setError(null);
    setBusy(true);
    try {
      await appleTV.submitAirPlayPin(deviceId, pin);
      if (mine !== attempt.current) return;
      onClose();
      onPaired?.();
    } catch (e) {
      if (mine !== attempt.current) return;
      setStarted(false);
      setPin('');
      setError(plainMessage(e, 'Pairing failed. Check the code and try again.'));
    } finally {
      if (mine === attempt.current) setBusy(false);
    }
  };
  const close = () => {
    attempt.current++;
    appleTV.cancelPairing(deviceId);
    onClose();
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- only opening it asks the TV for a code
  useEffect(() => { if (visible) void start(); }, [visible]);

  return (
    <Dialog
      visible={visible}
      onClose={close}
      icon={icon}
      title={title}
      actions={
        <>
          <Button label="Later" onPress={close} style={styles.action} />
          <Button
            label={started || busy ? 'Pair' : 'Try again'}
            kind="filled"
            busy={busy}
            disabled={started && pin.length !== 4}
            onPress={() => void (started ? submit() : start())}
            style={styles.action}
          />
        </>
      }
    >
      <Text color="onSurfaceVariant" style={styles.text}>{children}</Text>
      {started ? (
        <TextInput
          value={pin}
          onChangeText={setPin}
          keyboardType="number-pad"
          maxLength={4}
          autoFocus
          accessibilityLabel="AirPlay pairing code"
          style={styles.input}
        />
      ) : null}
      {error ? <Text color="error" accessibilityRole="alert" style={styles.text}>{error}</Text> : null}
    </Dialog>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  action: { flex: 1 },
  text: { textAlign: 'center' },
  input: { alignSelf: 'stretch', fontFamily: FONT.semibold, fontSize: 32, textAlign: 'center', letterSpacing: 10, color: c.onSurface, backgroundColor: c.well, borderRadius: 20, paddingVertical: 10 },
});
