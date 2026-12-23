import { useEffect } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import type { AppleTVDeviceInfo } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { openPanel } from '../shell/panels';
import { phoneAudioSupported, playOn, usePhoneAudio } from '../speakers/phoneAudio';
import { systemOf } from '../speakers/receivers';
import { useStyles, type Colors } from '../theme/theme';
import { Icon } from '../ui/Icon';
import { PRESS_OUT } from '../ui/motion';
import { Press } from '../ui/Press';
import { Text } from '../ui/Text';

/** What a speaker is playing. */
export function SpeakerPad({ device, space }: { device: AppleTVDeviceInfo; space: { width: number; height: number } }) {
  const styles = useStyles(makeStyles);
  const { playback, artworkBase64 } = useAppleTV();
  const { state: phoneAudio } = usePhoneAudio();
  const here = phoneAudio?.speakers.some(speaker => speaker.id === device.id) ?? false;
  const title = playback?.title;
  // Room for two lines of title, the artist, the button and the space around them.
  const size = Math.max(72, Math.min(236, space.width - 56, space.height - 210));
  const shrunk = useSharedValue(1);
  const playing = playback?.playbackState === 'playing';
  useEffect(() => { shrunk.value = withSpring(playing ? 1 : 0.9, PRESS_OUT); }, [playing, shrunk]);
  const art = useAnimatedStyle(() => ({ transform: [{ scale: shrunk.value }] }));

  return (
    <View style={styles.content}>
      {space.height > 0 ? (
        <Animated.View style={[styles.art, { width: size, height: size, borderRadius: size * 0.12 }, art]}>
          {artworkBase64 && title ? (
            <Image accessibilityIgnoresInvertColors source={{ uri: `data:image/jpeg;base64,${artworkBase64}` }} style={{ width: size, height: size }} />
          ) : <Icon name="music_note" size={size * 0.36} color="onPrimaryContainer" />}
        </Animated.View>
      ) : null}
      <Text variant="headline" numberOfLines={2} style={styles.title}>{title ?? 'Nothing playing'}</Text>
      {title && playback?.artist ? <Text color="onSurfaceVariant" numberOfLines={1} style={styles.artist}>{playback.artist}</Text> : null}
      {phoneAudioSupported && systemOf(device) && space.height > 260 ? (
        <Press
          accessibilityLabel={here ? 'Phone audio' : `Play phone audio on ${device.name}`}
          radius={22}
          pressedRadius={12}
          selected={here}
          onPress={() => {
            openPanel('phoneAudio');
            if (!here) void playOn(device);
          }}
          style={[styles.chip, here ? styles.chipOn : null]}
        >
          <View style={styles.chipContent}>
            <Icon name="speaker" size={20} color={here ? 'onPrimary' : 'onSurface'} />
            <Text variant="section" color={here ? 'onPrimary' : 'onSurface'}>{here ? 'Playing phone audio' : 'Play phone audio'}</Text>
          </View>
        </Press>
      ) : null}
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  chip: { height: 44, marginTop: 20, paddingLeft: 14, paddingRight: 18, borderWidth: 1.5, borderColor: c.outline, backgroundColor: c.surfaceContainerHigh },
  chipOn: { borderColor: c.primary, backgroundColor: c.primary },
  chipContent: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  art: { backgroundColor: c.primaryContainer, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  title: { marginTop: 22, textAlign: 'center' },
  artist: { textAlign: 'center' },
});
