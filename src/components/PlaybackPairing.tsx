import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useStyles, type Colors } from '../theme/theme';
import { Icon } from '../ui/Icon';
import { Row } from '../ui/List';
import { Press } from '../ui/Press';
import { Text } from '../ui/Text';
import { AirPlayCode } from './AirPlayCode';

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
  return (
    <>
      {kind === 'row' ? (
        <Row first={first} last={last} icon="movie" title="Playback details" detail="Pair once for titles and lock-screen controls" onPress={() => setOpen(true)} />
      ) : (
        <Press onPress={() => setOpen(true)} accessibilityLabel="Set up playback" radius={22} pressedRadius={12} style={styles.pill}>
          <View style={styles.pillContent}>
            <Icon name="movie" size={20} />
            <Text variant="section">Set up playback</Text>
          </View>
        </Press>
      )}
      <AirPlayCode visible={open} deviceId={deviceId} icon="movie" title={`Playback controls for ${deviceName}`} onClose={() => setOpen(false)}>
        Enter the AirPlay code shown on your TV.
      </AirPlayCode>
    </>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  pill: { height: 44, paddingHorizontal: 18, backgroundColor: c.surfaceContainerHigh, alignSelf: 'center' },
  pillContent: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
