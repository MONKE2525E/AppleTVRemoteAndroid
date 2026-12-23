import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import type { Rect } from '../adaptive/geometry';
import { deviceKind, isMediaTarget, kindLabel } from '../appletv/deviceKinds';
import type { ConnectionState, PlaybackInfo, RemoteButton } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { DeviceIcon } from '../components/icons/DeviceIcons';
import { PlaybackPairing } from '../components/PlaybackPairing';
import { ConnectionMessage } from '../devices/ConnectionMessage';
import { useInputMode } from '../settings/preferences';
import { openPanel } from '../shell/panels';
import { useColors, useStyles, type Colors } from '../theme/theme';
import { RoundButton } from '../ui/Button';
import { Icon, type IconName } from '../ui/Icon';
import { FADE_IN, POP_IN } from '../ui/motion';
import { Press } from '../ui/Press';
import { Text } from '../ui/Text';
import { ButtonDial } from './ButtonDial';
import { placeDial } from './dial';
import { canHold } from './holds';
import { PullHandle, usePull, type Pull } from './PullHandle';
import { SpeakerPad } from './SpeakerPad';
import { SpinRing } from './SpinRing';
import { SwipePad } from './SwipePad';
import { TypeField } from './TypeField';
import type { TextEntry } from './useTextEntry';
import { VolumeSlider } from './VolumeSlider';

/** Seen on a remote with everything showing; below this the round keys shrink. */
const FULL_HEIGHT = 600;
const COLUMN = 364;

interface RemoteProps {
  connection: ConnectionState;
  area: Rect;
  /** Buttons beside the pad instead of below it. */
  row: boolean;
  mirrored: boolean;
  entry: TextEntry;
  /** Draws the text field here. A split screen has it on the other side. */
  showField: boolean;
  /** Pulls the apps up over the remote. */
  apps: Pull;
  /** False when the apps have their own side. */
  pullable: boolean;
}

export function Remote({ connection, area, row, mirrored, entry, showField, apps, pullable }: RemoteProps) {
  const { playback, capabilities, volume, commands } = useAppleTV();
  const inputMode = useInputMode();
  const [muted, setMuted] = useState(false);
  const [asleep, setAsleep] = useState(false);
  const [spinning, setSpinning] = useState(false);

  const live = connection.state === 'connected';
  const device = connection.state === 'disconnected' ? null : connection.device;
  const kind = device ? deviceKind(device) : null;
  const roku = kind === 'roku';
  const fireTv = kind === 'fire_tv';
  // These don't say what is playing or whether they are on, but have a toggle for both.
  const toggles = fireTv || kind === 'android_tv';
  const speaker = live && isMediaTarget(connection.device);
  // Some TVs leave the volume to an amplifier, and some speakers fix it.
  const fixedVolume = fireTv ? !capabilities?.volume : speaker && capabilities?.volume === false;
  // What a Cast speaker takes depends on the app playing to it.
  const refuses = (command: 'play' | 'nextTrack' | 'previousTrack') => kind === 'cast' && !capabilities?.[command];

  // These belong to one device.
  useEffect(() => {
    setMuted(false);
    setAsleep(false);
    setSpinning(false);
  }, [device?.id]);
  // Speakers report their volume, so the button can follow a change made elsewhere.
  useEffect(() => {
    if (speaker && volume !== null) setMuted(volume === 0);
  }, [speaker, volume]);

  const playing = live && playback?.playbackState === 'playing';
  const showSkip = live && !speaker && (
    (playback !== null && playback.playbackState !== 'unknown' && playback.playbackState !== 'stopped') ||
    capabilities?.skipForward === true ||
    capabilities?.skipBackward === true);
  // Only Apple TVs report a position and accept a skip of any length.
  const timed = showSkip && kind === 'apple_tv' && playback?.duration && playback.elapsedTime !== null
    ? (playback as PlaybackInfo & { duration: number })
    : null;
  const ring = spinning && timed !== null && !entry.open;

  useEffect(() => {
    if (!timed) setSpinning(false);
  }, [timed]);
  useEffect(() => {
    if (!ring) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setSpinning(false);
      return true;
    });
    return () => subscription.remove();
  }, [ring]);

  const skip = (forward: boolean) => {
    if (roku) commands.pressButton(forward ? 'FAST_FORWARD' : 'REWIND');
    else commands.skipBy(forward ? 10 : -10);
  };
  const toggleMute = () => {
    commands.setMuted(!muted);
    setMuted(!muted);
  };
  const togglePower = () => {
    if (toggles) {
      commands.pressButton('POWER');
      return;
    }
    if (asleep && device) commands.wake(device.id);
    else commands.sleep();
    setAsleep(!asleep);
  };

  const hold = (button: RemoteButton) => (canHold(kind, button) ? () => { commands.holdButton(button); } : undefined);

  const width = row ? Math.min(COLUMN, area.width * 0.48) : area.width - 32;
  // Half of a small foldable: the keys and the device name use every dp of it.
  const narrow = width < 340;
  const scale = Math.max(0.7, Math.min(1, area.height / (row ? 340 : FULL_HEIGHT), width / 308));
  const top = (
    <TopRow
      narrow={narrow}
      name={device?.name ?? 'Choose a device'}
      label={device ? `${device.name}, ${kindLabel(device)}. Change device` : 'Choose a device'}
      leading={device ? <PillIcon device={device} /> : <Icon name="devices" />}
      before={fixedVolume ? null : (
        <RoundButton
          icon="volume_off"
          accessibilityLabel={muted ? 'Unmute' : 'Mute'}
          selected={muted}
          disabled={!live}
          fill={muted ? 'primary' : 'key'}
          color={muted ? 'onPrimary' : 'onKey'}
          onPress={toggleMute}
          style={live ? null : DIM}
        />
      )}
      after={speaker ? (
        <RoundButton icon="settings" accessibilityLabel="Settings" onPress={() => openPanel('settings')} />
      ) : (
        <RoundButton icon="power_settings_new" accessibilityLabel="Power" disabled={!live} onPress={togglePower} onLongPress={hold('POWER')} style={live ? null : DIM} />
      )}
    />
  );

  const playIcon: IconName = toggles ? 'play_pause' : playing ? 'pause' : 'play_arrow';
  const playLabel = toggles ? 'Play or pause' : playing ? 'Pause' : 'Play';
  const keys = speaker ? (
    <Keys scale={scale} narrow={narrow}>
      <RoundButton size={84 * scale} iconSize={32} icon="skip_previous" accessibilityLabel="Previous" disabled={refuses('previousTrack')} onPress={() => commands.pressButton('PREVIOUS')} style={refuses('previousTrack') ? DIM : null} />
      <RoundButton size={116 * scale} iconSize={42} icon={playIcon} accessibilityLabel={playLabel} fill="primaryContainer" color="onPrimaryContainer" disabled={refuses('play')} onPress={() => commands.playPause()} style={refuses('play') ? DIM : null} />
      <RoundButton size={84 * scale} iconSize={32} icon="skip_next" accessibilityLabel="Next" disabled={refuses('nextTrack')} onPress={() => commands.pressButton('NEXT')} style={refuses('nextTrack') ? DIM : null} />
    </Keys>
  ) : (
    <Keys scale={scale} narrow={narrow} dim={!live}>
      <RoundButton
        size={84 * scale} iconSize={32} icon={playIcon} accessibilityLabel={playLabel} disabled={!live}
        fill={playing ? 'primary' : 'key'} color={playing ? 'onPrimary' : 'onKey'}
        onPress={() => commands.playPause()} onLongPress={hold('PLAY_PAUSE')}
      />
      <RoundButton size={116 * scale} iconSize={42} icon="arrow_back" accessibilityLabel="Back" disabled={!live} fill="primaryContainer" color="onPrimaryContainer" onPress={() => commands.pressButton('MENU')} onLongPress={hold('MENU')} />
      <RoundButton size={84 * scale} iconSize={32} icon="home" accessibilityLabel="TV Home" disabled={!live} onPress={() => commands.pressButton('HOME')} onLongPress={hold('HOME')} />
    </Keys>
  );

  const pad = (
    <Pad
      connection={connection}
      speaker={speaker}
      buttons={inputMode === 'buttons'}
      row={row}
      skip={showSkip && !entry.open ? skip : undefined}
      skipLabels={roku ? ['Rewind', 'Fast forward'] : ['Skip back 10 seconds', 'Skip forward 10 seconds']}
      ring={ring ? timed : null}
      onRing={timed ? setSpinning : undefined}
      entry={entry}
      apps={apps}
      pullable={pullable && live && !speaker && !entry.open && !ring}
    />
  );
  const slider = speaker && !fixedVolume ? <VolumeSlider volume={volume} muted={muted} onChange={commands.setVolume} /> : null;
  const field = entry.open && showField ? <TypeField entry={entry} /> : null;

  if (row) {
    return (
      <View style={[styles.row, mirrored ? styles.reversed : null, { paddingVertical: area.height < 340 ? 8 : 12 }]}>
        <View style={styles.fill}>{pad}</View>
        <View style={{ width }}>
          {top}
          {slider ? <View style={styles.slider}>{slider}</View> : null}
          <View style={styles.beside}>{field ?? keys}</View>
        </View>
      </View>
    );
  }
  return (
    <View style={styles.column}>
      {top}
      <View style={styles.fill}>{pad}</View>
      {slider}
      {/* While typing, the phone's keyboard needs the room. */}
      {entry.open ? field : keys}
    </View>
  );
}

function PillIcon({ device }: { device: Parameters<typeof DeviceIcon>[0]['device'] }) {
  return <DeviceIcon device={device} size={24} color={useColors().onKey} />;
}

function TopRow({ narrow, name, label, leading, before, after }: { narrow: boolean; name: string; label: string; leading: ReactNode; before: ReactNode; after: ReactNode }) {
  const themed = useStyles(makeStyles);
  return (
    <View style={styles.top}>
      {before}
      <Press accessibilityLabel={label} haptic="selection" radius={28} pressedRadius={16} onPress={() => openPanel('devices')} style={[themed.pill, narrow ? styles.pillNarrow : null]}>
        <View style={[styles.pillContent, narrow ? styles.tight : null]}>
          {leading}
          <Text variant="label" numberOfLines={1} style={styles.fill}>{name}</Text>
          <Icon name="keyboard_arrow_down" />
        </View>
      </Press>
      {after}
    </View>
  );
}

function Keys({ scale, narrow, dim = false, children }: { scale: number; narrow: boolean; dim?: boolean; children: ReactNode }) {
  return <View style={[styles.keys, narrow ? null : styles.inset, { minHeight: 116 * scale }, dim ? DIM : null]}>{children}</View>;
}

interface PadProps {
  connection: ConnectionState;
  speaker: boolean;
  buttons: boolean;
  row: boolean;
  skip?: (forward: boolean) => void;
  skipLabels: readonly [string, string];
  ring: (PlaybackInfo & { duration: number }) | null;
  /** Opens or closes the ring. Absent when the device can't use it. */
  onRing?: (open: boolean) => void;
  entry: TextEntry;
  apps: Pull;
  pullable: boolean;
}

/** The dark well: a touchpad, arrows, the spin ring, what a speaker plays, or why nothing is connected. */
function Pad({ connection, speaker, buttons, row, skip, skipLabels, ring, onRing, entry, apps, pullable }: PadProps) {
  const themed = useStyles(makeStyles);
  const [size, setSize] = useState({ width: 0, height: 0 });
  // The pad has controls of its own on top, so it stays mounted while it resizes.
  const measured = size.height > 0;
  const live = connection.state === 'connected';
  const setup = live && !speaker && !connection.airplayPaired;
  const type = entry.available && !entry.open;
  const pills = !ring && (setup || type);
  const corners = skip !== undefined && !ring;
  const pull = usePull(apps, pullable, size.height);
  const ringSpace = { ...size, corners: false, handle: false, pills: false };

  return (
    <GestureDetector gesture={pull}>
      <View
        collapsable={false}
        style={styles.fill}
        onLayout={event => {
          const { width, height } = event.nativeEvent.layout;
          setSize(current => (current.width === width && current.height === height ? current : { width, height }));
        }}
      >
        <View style={themed.pad}>
          {!live ? <ConnectionMessage connection={connection} compact={size.height < 380} /> : null}
          {live && speaker ? <SpeakerPad device={connection.device} space={size} /> : null}
          {live && !speaker && ring && measured ? (
            <Animated.View key="ring" entering={POP_IN} style={StyleSheet.absoluteFill}>
              <SpinRing playback={ring} line={!row && size.height > 400} {...placeDial(ringSpace)} />
            </Animated.View>
          ) : null}
          {live && !speaker && !ring && buttons && measured ? (
            <Animated.View key="dial" entering={FADE_IN} style={StyleSheet.absoluteFill}>
              <ButtonDial {...placeDial({ ...size, corners, handle: pullable, pills })} />
            </Animated.View>
          ) : null}
          {live && !speaker && !ring && !buttons ? <SwipePad pull={pull} /> : null}
        </View>
        {pills ? (
          <View pointerEvents="box-none" style={styles.pills}>
            {setup ? <PlaybackPairing kind="pill" deviceId={connection.device.id} deviceName={connection.device.name} /> : null}
            {type ? (
              <Press accessibilityLabel="Type on TV" radius={22} pressedRadius={12} onPress={entry.show} style={themed.chip}>
                <View style={styles.chipContent}>
                  <Icon name="keyboard" size={20} />
                  <Text variant="section">Type</Text>
                </View>
              </Press>
            ) : null}
          </View>
        ) : null}
        {ring ? (
          <RoundButton icon="check" fill={null} color="onSurfaceVariant" accessibilityLabel="Done" onPress={() => onRing?.(false)} style={styles.gear} />
        ) : speaker ? null : (
          <RoundButton icon="settings" fill={null} color="onSurfaceVariant" haptic="selection" accessibilityLabel="Settings" onPress={() => openPanel('settings')} style={styles.gear} />
        )}
        {corners ? (
          <>
            <RoundButton
              icon="fast_rewind" width={72} fill="surfaceContainerHigh" accessibilityLabel={skipLabels[0]}
              onPress={() => skip(false)} onLongPress={onRing ? () => onRing(true) : undefined} style={styles.back}
            />
            <RoundButton
              icon="fast_forward" width={72} fill="surfaceContainerHigh" accessibilityLabel={skipLabels[1]}
              onPress={() => skip(true)} onLongPress={onRing ? () => onRing(true) : undefined} style={styles.forward}
            />
          </>
        ) : null}
        {pullable ? <PullHandle {...apps} /> : null}
      </View>
    </GestureDetector>
  );
}

const DIM = { opacity: 0.38 };

const styles = StyleSheet.create({
  fill: { flex: 1 },
  column: { flex: 1, gap: 16, paddingTop: 8, paddingHorizontal: 16, paddingBottom: 12 },
  row: { flex: 1, flexDirection: 'row', gap: 20, paddingHorizontal: 20 },
  reversed: { flexDirection: 'row-reverse' },
  beside: { flex: 1, justifyContent: 'center' },
  slider: { marginTop: 16 },
  top: { flexDirection: 'row', height: 56, gap: 8 },
  pillContent: { flexDirection: 'row', alignItems: 'center', gap: 12, alignSelf: 'stretch' },
  // 284dp of keys, spread out until they reach the pad's corners.
  keys: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', alignSelf: 'center', width: '100%', maxWidth: 380 },
  inset: { paddingHorizontal: '6%' },
  pillNarrow: { paddingLeft: 16, paddingRight: 10 },
  tight: { gap: 8 },
  pills: { position: 'absolute', top: 14, left: 14, gap: 8, alignItems: 'flex-start' },
  chipContent: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  gear: { position: 'absolute', top: 8, right: 8 },
  back: { position: 'absolute', bottom: 14, left: 14 },
  forward: { position: 'absolute', bottom: 14, right: 14 },
});

const makeStyles = (c: Colors) => StyleSheet.create({
  pad: { flex: 1, borderRadius: 36, backgroundColor: c.well, overflow: 'hidden' },
  pill: { flex: 1, height: 56, paddingLeft: 20, paddingRight: 16, backgroundColor: c.key },
  chip: { height: 44, paddingLeft: 14, paddingRight: 18, backgroundColor: c.surfaceContainerHigh },
});
