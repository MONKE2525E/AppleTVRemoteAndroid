import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { appleTV } from '../appletv/client';
import { plainMessage } from '../appletv/deviceKinds';
import { useStyles, type Colors } from '../theme/theme';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { Row } from '../ui/List';
import { Press } from '../ui/Press';
import { FONT, Text } from '../ui/Text';

interface PlaybackPairingProps {
  deviceId: string;
  deviceName: string;
  /** A list row in settings, or a pill on the remote. */
  kind: 'row' | 'pill';
  first?: boolean;
  last?: boolean;
}

export function PlaybackPairing({ deviceId, deviceName, kind, first, last }: PlaybackPairingProps) {
  const styles = useStyles(makeStyles);
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setOpen(true);
    setError(null);
    setBusy(true);
    try {
      await appleTV.startAirPlayPairing(deviceId);
      setStarted(true);
    } catch (e) {
      setError(plainMessage(e, 'Could not start playback pairing.'));
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    appleTV.cancelPairing(deviceId);
    setOpen(false);
    setStarted(false);
    setPin('');
  };
  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      await appleTV.submitAirPlayPin(deviceId, pin);
      setOpen(false);
    } catch (e) {
      setStarted(false);
      setPin('');
      setError(plainMessage(e, 'Pairing failed. Check the code and try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {kind === 'row' ? (
        <Row first={first} last={last} icon="movie" title="Playback details" detail="Pair once for titles and lock-screen controls" onPress={() => void start()} />
      ) : (
        <Press onPress={() => void start()} accessibilityLabel="Set up playback" radius={22} pressedRadius={12} style={styles.pill}>
          <View style={styles.pillContent}>
            <Icon name="movie" size={20} />
            <Text variant="section">Set up playback</Text>
          </View>
        </Press>
      )}
      <Dialog
        visible={open}
        onClose={close}
        icon="movie"
        title={`Playback controls for ${deviceName}`}
        actions={
          <>
            <Button label="Later" onPress={close} disabled={busy} style={styles.action} />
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
        <Text color="onSurfaceVariant" style={styles.text}>Enter the AirPlay code shown on your TV.</Text>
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
    </>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  pill: { height: 44, paddingHorizontal: 18, backgroundColor: c.surfaceContainerHigh, alignSelf: 'center' },
  pillContent: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  action: { flex: 1 },
  text: { textAlign: 'center' },
  input: { alignSelf: 'stretch', fontFamily: FONT.semibold, fontSize: 32, textAlign: 'center', letterSpacing: 10, color: c.onSurface, backgroundColor: c.well, borderRadius: 20, paddingVertical: 10 },
});
