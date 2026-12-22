import { Speaker, TvMinimal } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { displayKind, type DisplayKind } from '../../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../../appletv/types';
import { useColors } from '../../theme/theme';
import { MATERIAL_SYMBOLS } from '../../ui/materialSymbols';
import { BRAND_ICONS } from './brandIcons';

const BRANDS: Partial<Record<DisplayKind, keyof typeof BRAND_ICONS>> = {
  apple_tv: 'appleTv',
  roku: 'roku',
  fire_tv: 'fireTv',
  android_tv: 'googleTv',
  google_home: 'googleHome',
  nest_audio: 'nestAudio',
  nest_mini: 'nestMini',
  nest_hub: 'nestHub',
  homepod: 'homePod',
  homepod_mini: 'homePodMini',
};

/** Library icon for a device. The slot is always 1.5 times as wide as it is tall, so names line up. */
export function DeviceIcon({ device, size = 20, color }: { device: AppleTVDeviceInfo; size?: number; color?: string }) {
  const colors = useColors();
  const fill = color ?? colors.onSurface;
  const kind = displayKind(device);
  const brand = BRANDS[kind];
  if (brand) {
    const { viewBox, path } = BRAND_ICONS[brand];
    return (
      <Svg width={size * 1.5} height={size} viewBox={viewBox}>
        <Path d={path} fill={fill} />
      </Svg>
    );
  }
  if (kind === 'cast_group') {
    return (
      <Svg width={size * 1.5} height={size} viewBox="-240 -960 1440 960">
        <Path d={MATERIAL_SYMBOLS.speaker_group} fill={fill} />
      </Svg>
    );
  }
  const Generic = kind === 'airplay_tv' || kind === 'cast_tv' ? TvMinimal : Speaker;
  return (
    <View style={[styles.slot, { width: size * 1.5, height: size }]}>
      <Generic size={size} color={fill} />
    </View>
  );
}

const styles = StyleSheet.create({ slot: { alignItems: 'center', justifyContent: 'center' } });
