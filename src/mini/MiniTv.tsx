import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { deviceKind, failureMessage, isMediaTarget } from '../appletv/deviceKinds';
import type { ConnectionState, RemoteButton } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { ButtonDial } from '../remote/ButtonDial';
import { canHold } from '../remote/holds';
import { SwipePad } from '../remote/SwipePad';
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

/**
 * What the connected device plays, or a simplified remote for it.
 * `swipes` is the touchpad instead of arrows, as set for the full remote.
 */
export function MiniTv({ remote, swipes, onRemote }: { remote: boolean; swipes: boolean; onRemote: (remote: boolean) => void }) {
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
  const hold = (button: RemoteButton) => (canHold(kind, button) ? () => { commands.holdButton(button); } : undefined);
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
      onLongPress={hold('PLAY_PAUSE')}
    />
  );

  if (remote && !speaker) {
    // Leaves room for the title and the keys on a phone that lies on its side.
    const radius = Math.max(84, Math.min(124, (window.height - 300) / 2));
    return (
      <>
        <View style={[styles.pad, { height: radius * 2 + 32 }]}>{swipes ? <SwipePad /> : <ButtonDial radius={radius} centre={radius + 16} />}</View>
        <View style={styles.keys}>
          <RoundButton size={72} iconSize={28} icon="arrow_back" accessibilityLabel="Back" onPress={() => commands.pressButton('MENU')} onLongPress={hold('MENU')} />
          <RoundButton size={72} iconSize={28} icon="home" accessibilityLabel="TV Home" onPress={() => commands.pressButton('HOME')} onLongPress={hold('HOME')} />
          {play(72)}
        </View>
        {capabilities?.volume ? (
          <View style={styles.volume}>
            <RoundButton icon="volume_down" width={140} accessibilityLabel="Volume down" onPress={() => commands.pressButton('VOLUME_DOWN')} onHold={down => commands.followHold('VOLUME_DOWN', down)} style={styles.fill} />
            <RoundButton icon="volume_up" width={140} accessibilityLabel="Volume up" onPress={() => commands.pressButton('VOLUME_UP')} onHold={down => commands.followHold('VOLUME_UP', down)} style={styles.fill} />
          </View>
        ) : null}
        <Button label="Now playing" kind="text" onPress={() => onRemote(false)} style={styles.back} />
      </>
    );
  }

  const title = playback?.title ?? playback?.appName;
  const picture = artworkBase64 && title ? { uri: `data:image/jpeg;base64,${artworkBase64}` } : null;
  const skip = (button: 'PREVIOUS' | 'NEXT') => {
    const refused = kind === 'cast' && !capabilities?.[button === 'NEXT' ? 'nextTrack' : 'previousTrack'];
    return refused ? null : (
      <RoundButton
        size={48} fill={null} color="onSurface"
        icon={button === 'NEXT' ? 'skip_next' : 'skip_previous'}
        accessibilityLabel={button === 'NEXT' ? 'Next' : 'Previous'}
        onPress={() => commands.pressButton(button)}
      />
    );
  };
  const details = [playback?.artist, playback?.appName].filter(text => text && text !== title).join(' · ');
  return (
    <>
      <View style={styles.card}>
        {picture ? <Image accessibilityIgnoresInvertColors source={picture} blurRadius={24} resizeMode="cover" style={styles.backdrop} /> : null}
        <View style={styles.art}>
          {picture ? (
            <Image accessibilityIgnoresInvertColors source={picture} style={styles.picture} />
          ) : <Icon name={speaker ? 'music_note' : 'movie'} size={32} color="onPrimaryContainer" />}
        </View>
        <View style={styles.text}>
          <Text variant="label" numberOfLines={2}>{title ?? 'Nothing playing'}</Text>
          {details ? <Text variant="small" color="onSurfaceVariant" numberOfLines={1}>{details}</Text> : null}
        </View>
        {speaker ? null : play(64)}
        {speaker ? <View style={styles.transport}>{skip('PREVIOUS')}{play(64)}{skip('NEXT')}</View> : null}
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
  card: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, padding: 16, borderRadius: 28, backgroundColor: c.well, overflow: 'hidden' },
  // Faint enough that the text on it stays readable in both themes.
  backdrop: { ...StyleSheet.absoluteFill, width: undefined, height: undefined, opacity: 0.32 },
  transport: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 20 },
  art: { width: 72, height: 72, borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: c.primaryContainer },
  picture: { width: 72, height: 72 },
  text: { flex: 1, gap: 2 },
  slider: { marginTop: 16 },
  open: { marginTop: 12, borderWidth: 1.5, borderColor: c.outline },
  pad: { borderRadius: 36, backgroundColor: c.well, overflow: 'hidden' },
  keys: { flexDirection: 'row', justifyContent: 'space-evenly', marginTop: 16 },
  volume: { flexDirection: 'row', gap: 8, marginTop: 16 },
  fill: { flex: 1 },
  back: { marginTop: 4 },
});
