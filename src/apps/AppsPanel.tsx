import { useEffect, useState } from 'react';
import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import Animated, { cancelAnimation, interpolate, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { lookupAppleArtwork, rokuIconUri } from '../appletv/appIcons';
import { appleTV } from '../appletv/client';
import { deviceKind } from '../appletv/deviceKinds';
import { systemAppIcon } from '../appletv/systemAppIcons';
import type { AppInfo, AppleTVDeviceInfo } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { useStyles, type Colors } from '../theme/theme';
import { Button } from '../ui/Button';
import { FADE_IN } from '../ui/motion';
import { Press } from '../ui/Press';
import { SheetScroll } from '../ui/Sheet';
import { Text } from '../ui/Text';

/** Height over width. tvOS art is a wide tile; Roku channel art is closer to 4:3. */
const TILE_ASPECT = 0.6;
const ROKU_TILE_ASPECT = 0.75;
const GAP = 10;
const PADDING = 16;
const TILE = 118;

type LoadState = 'loading' | 'ready' | 'error';
type AppIcon = ImageSourcePropType | string | null;

interface AppsPanelProps {
  device: AppleTVDeviceInfo;
  /** Loads the list whenever this turns true. */
  active: boolean;
  onLaunch?: () => void;
}

export function AppsPanel({ device, active, onLaunch }: AppsPanelProps) {
  const styles = useStyles(makeStyles);
  const { apps } = useAppleTV();
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [attempt, setAttempt] = useState(0);
  const [artwork, setArtwork] = useState<Record<string, string>>({});
  const [width, setWidth] = useState(0);
  const roku = deviceKind(device) === 'roku';
  const aspect = roku ? ROKU_TILE_ASPECT : TILE_ASPECT;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setLoadState('loading');
    appleTV.loadApps().then(ok => { if (!cancelled) setLoadState(ok ? 'ready' : 'error'); }, () => {});
    return () => { cancelled = true; };
  }, [active, attempt, device.id]);

  useEffect(() => {
    const missing = apps.filter(app => !app.iconUri).map(app => app.bundleId);
    if (roku || missing.length === 0) return;
    let cancelled = false;
    lookupAppleArtwork(missing).then(found => { if (!cancelled) setArtwork(found); }, () => {});
    return () => { cancelled = true; };
  }, [apps, roku]);

  const iconFor = (app: AppInfo): AppIcon =>
    roku ? rokuIconUri(device, app.bundleId) : app.iconUri ?? systemAppIcon(app.bundleId) ?? artwork[app.bundleId] ?? null;

  const columns = Math.max(3, Math.floor((width - PADDING * 2 + GAP) / (TILE + GAP)));
  // Rounded down so float error can never push the last column onto the next row.
  const tile = Math.max(0, Math.floor((width - PADDING * 2 - GAP * (columns - 1)) / columns));

  return (
    <View style={styles.panel} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      {apps.length > 0 && loadState !== 'error' ? (
        <SheetScroll contentContainerStyle={styles.grid}>
          {apps.map(app => (
            <AppTile
              key={`${device.id}:${app.bundleId}`}
              app={app}
              icon={iconFor(app)}
              width={tile}
              height={tile * aspect}
              onPress={() => {
                appleTV.launchApp(app.bundleId);
                onLaunch?.();
              }}
            />
          ))}
        </SheetScroll>
      ) : loadState === 'error' ? (
        <Animated.View entering={FADE_IN} style={styles.message}>
          <Text color="onSurfaceVariant" style={styles.centred}>Couldn't load apps from {device.name}.</Text>
          <Button label="Try again" icon="refresh" accessibilityLabel="Retry loading apps" onPress={() => setAttempt(n => n + 1)} />
        </Animated.View>
      ) : loadState === 'ready' ? (
        <Animated.View entering={FADE_IN} style={styles.message}>
          <Text color="onSurfaceVariant">No apps found.</Text>
        </Animated.View>
      ) : (
        <Skeleton count={columns * 4} width={tile} height={tile * aspect} />
      )}
    </View>
  );
}

function AppTile({ app, icon, width, height, onPress }: { app: AppInfo; icon: AppIcon; width: number; height: number; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  const [failed, setFailed] = useState<AppIcon>(null);
  return (
    <View style={{ width }}>
      <Press accessibilityLabel={`Open ${app.name}`} haptic="medium" radius={20} pressedRadius={30} onPress={onPress} style={[styles.tile, { width, height }]}>
        {icon && failed !== icon ? (
          <Image source={typeof icon === 'string' ? { uri: icon } : icon} resizeMode="cover" onError={() => setFailed(icon)} style={{ width, height }} />
        ) : (
          <Text variant="headline" color="onSecondaryContainer">{app.name.trim().charAt(0).toUpperCase()}</Text>
        )}
      </Press>
      <Text numberOfLines={1} importantForAccessibility="no" style={styles.name}>{app.name}</Text>
    </View>
  );
}

function Skeleton({ count, width, height }: { count: number; width: number; height: number }) {
  const styles = useStyles(makeStyles);
  const pulse = useSharedValue(0);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(1, { duration: 700 }), -1, true);
    return () => cancelAnimation(pulse);
  }, [pulse]);
  const style = useAnimatedStyle(() => ({ opacity: interpolate(pulse.value, [0, 1], [0.45, 0.9]) }));
  return (
    <Animated.View accessible accessibilityLabel="Loading apps" style={[styles.grid, style]}>
      {Array.from({ length: count }, (_, index) => <View key={index} style={[styles.skeleton, { width, height }]} />)}
    </Animated.View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  panel: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: GAP, rowGap: 16, paddingHorizontal: PADDING, paddingBottom: 32 },
  tile: { backgroundColor: c.secondaryContainer },
  name: { fontSize: 13, lineHeight: 18, marginTop: 6, textAlign: 'center' },
  skeleton: { borderRadius: 20, marginBottom: 24, backgroundColor: c.surfaceContainerHighest },
  message: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, paddingHorizontal: 32, paddingBottom: 48 },
  centred: { textAlign: 'center' },
});
