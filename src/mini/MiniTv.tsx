import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { deviceKind, failureMessage, isMediaTarget } from '../appletv/deviceKinds';
import type { ConnectionState } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { ButtonDial } from '../remote/ButtonDial';
import { VolumeSlider } from '../remote/VolumeSlider';
import { useStyles, type Colors } from '../theme/theme';
import { Button, RoundButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Text } from '../ui/Text';

/** Why there is nothing to control, or null when there is. */
function problem(connection: ConnectionState): string | null {
  switch (connection.state) {
    case 'connected': return null;
    case 'connecting': return 'Connecting…';
    case 'failed': return failureMessage(connection.code, connection.device, connection.reason);
    default: return 'Not connected. Open TV Remote to choose a device.';
  }
}

/** What the connected device plays, or a simplified remote for it. */
export function MiniTv({ remote, onRemote }: { remote: boolean; onRemote: (remote: boolean) => void }) {
  const styles = useStyles(makeStyles);
  const { connection, playback, artworkBase64, capabilities, volume, commands } = useAppleTV();
  const window = useWindowDimensions();

  const why = problem(connection);
  if (why !== null || connection.state !== 'connected') {
    return <Text color="onSurfaceVariant" accessibilityLiveRegion="polite" style={styles.message}>{why}</Text>;
  }
  const { device } = connection;
  const kind = deviceKind(device);
  const speaker = isMediaTarget(device);
  // These don't say whether they are playing.
  const toggles = kind === 'fire_tv' || kind === 'android_tv';
  const playing = playback?.playbackState === 'playing';
  const play = (size: number) => (
    <RoundButton
      size={size}
      iconSize={size * 0.4}
      icon={toggles ? 'play_pause' : playing ? 'pause' : 'play_arrow'}
      accessibilityLabel={toggles ? 'Play or pause' : playing ? 'Pause' : 'Play'}
      fill="primary"
      color="onPrimary"
      disabled={kind === 'cast' && !capabilities?.play}
      onPress={() => commands.playPause()}
    />
  );

  if (remote && !speaker) {
    // Leaves room for the title and the keys on a phone that lies on its side.
    const radius = Math.max(84, Math.min(124, (window.height - 300) / 2));
    return (
      <>
        <View style={[styles.pad, { height: radius * 2 + 32 }]}><ButtonDial radius={radius} centre={radius + 16} /></View>
        <View style={styles.keys}>
          <RoundButton size={72} iconSize={28} icon="arrow_back" accessibilityLabel="Back" onPress={() => commands.pressButton('MENU')} />
          <RoundButton size={72} iconSize={28} icon="home" accessibilityLabel="TV Home" onPress={() => commands.pressButton('HOME')} onLongPress={() => commands.holdButton('HOME')} />
          {play(72)}
        </View>
        {capabilities?.volume ? (
          <View style={styles.volume}>
            <RoundButton icon="volume_down" width={140} accessibilityLabel="Volume down" onPress={() => commands.pressButton('VOLUME_DOWN')} style={styles.fill} />
            <RoundButton icon="volume_up" width={140} accessibilityLabel="Volume up" onPress={() => commands.pressButton('VOLUME_UP')} style={styles.fill} />
          </View>
        ) : null}
        <Button label="Now playing" kind="text" onPress={() => onRemote(false)} style={styles.back} />
      </>
    );
  }

  const title = playback?.title ?? playback?.appName;
  const details = [playback?.artist, playback?.appName].filter(text => text && text !== title).join(' · ');
  return (
    <>
      <View style={styles.card}>
        <View style={styles.art}>
          {artworkBase64 && title ? (
            <Image accessibilityIgnoresInvertColors source={{ uri: `data:image/jpeg;base64,${artworkBase64}` }} style={styles.picture} />
          ) : <Icon name={speaker ? 'music_note' : 'movie'} size={32} color="onPrimaryContainer" />}
        </View>
        <View style={styles.text}>
          <Text variant="label" numberOfLines={2}>{title ?? 'Nothing playing'}</Text>
          {details ? <Text variant="small" color="onSurfaceVariant" numberOfLines={1}>{details}</Text> : null}
        </View>
        {play(64)}
      </View>
      {speaker && capabilities?.volume !== false ? (
        <View style={styles.slider}><VolumeSlider volume={volume} muted={volume === 0} onChange={commands.setVolume} /></View>
      ) : null}
      {speaker ? null : <Button label="Remote" icon="settings_remote" kind="tonal" onPress={() => onRemote(true)} style={styles.open} />}
    </>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  message: { paddingHorizontal: 4, paddingVertical: 12 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 16, borderRadius: 28, backgroundColor: c.well },
  art: { width: 72, height: 72, borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: c.primaryContainer },
  picture: { width: 72, height: 72 },
  text: { flex: 1, gap: 2 },
  slider: { marginTop: 16 },
  open: { marginTop: 12 },
  pad: { borderRadius: 36, backgroundColor: c.well, overflow: 'hidden' },
  keys: { flexDirection: 'row', justifyContent: 'space-evenly', marginTop: 16 },
  volume: { flexDirection: 'row', gap: 8, marginTop: 16 },
  fill: { flex: 1 },
  back: { marginTop: 4 },
});
