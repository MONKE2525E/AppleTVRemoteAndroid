import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { BackHandler, StyleSheet, TextInput, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { codeLength, deviceNoun, isControllable, isRokuControlCode, kindLabel } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';
import { DeviceIcon } from '../components/icons/DeviceIcons';
import { NearbyPermissionCard } from '../components/NearbyPermissionCard';
import { RokuControlGuide } from '../components/RokuControlGuide';
import { useColors, useStyles, type Colors } from '../theme/theme';
import { Button, RoundButton } from '../ui/Button';
import { Row, Section, Value } from '../ui/List';
import { Page } from '../ui/Page';
import { Spinner } from '../ui/Spinner';
import { FONT, Text } from '../ui/Text';
import { deviceSections } from './deviceSections';
import { usePairing, type PairingStage } from './usePairing';

interface AddDevicePanelProps {
  onBack?: () => void;
  onDone: () => void;
  /** A device was picked. The panel must stay mounted until `onDone` or `onBack`, because it may still ask for a code. */
  onPick?: () => void;
  /** Shows a settings button, for when this is the only screen. */
  onSettings?: () => void;
}

export function AddDevicePanel({ onBack, onDone, onPick, onSettings }: AddDevicePanelProps) {
  const styles = useStyles(makeStyles);
  const colors = useColors();
  const { stage, pin, found, busyId, rejected, searching, pick, enterPin, retryPairing, cancelPairing, restartDiscovery } = usePairing(onDone);
  const entering = stage.kind === 'code';
  const choose = (device: AppleTVDeviceInfo) => {
    onPick?.();
    void pick(device);
  };

  useEffect(() => {
    if (!entering) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      cancelPairing();
      return true;
    });
    return () => subscription.remove();
  }, [entering, cancelPairing]);

  if (stage.kind === 'code') {
    return (
      <Page title="" onBack={cancelPairing}>
        <CodeForm stage={stage} pin={pin} onPin={enterPin} onRetry={() => void retryPairing()} />
      </Page>
    );
  }

  return (
    <Page
      title="Add device"
      onBack={onBack}
      trailing={onSettings ? <RoundButton icon="settings" size={48} fill={null} accessibilityLabel="Settings" onPress={onSettings} /> : null}
    >
      <SearchBar />
      <NearbyPermissionCard onGranted={restartDiscovery} />
      {rejected && isRokuControlCode(rejected.code) ? (
        <View style={styles.notice}>
          <RokuControlGuide code={rejected.code} busy={busyId === rejected.device.id} onRetry={() => choose(rejected.device)} />
        </View>
      ) : rejected ? (
        <Text color="error" accessibilityLiveRegion="polite" style={[styles.notice, styles.center]}>{rejected.message}</Text>
      ) : null}
      {found.length === 0 ? (
        <Text color="onSurfaceVariant" style={[styles.notice, styles.center]}>
          {searching ? 'Searching…' : 'No new devices found. Check your Wi-Fi.'}
        </Text>
      ) : null}
      {deviceSections(found).map(section => (
        <Section key={section.title} title={section.title}>
          {section.devices.map(device => {
            const supported = isControllable(device);
            return (
              <Row
                key={device.id}
                title={device.name}
                detail={kindLabel(device)}
                leading={<DeviceIcon device={device} color={supported ? colors.onSurface : colors.onSurfaceVariant} />}
                onPress={supported ? () => choose(device) : undefined}
                disabled={!supported || busyId != null}
                trailing={!supported ? <Value>Not supported</Value> : busyId === device.id ? <Spinner size={20} /> : undefined}
              />
            );
          })}
        </Section>
      ))}
      <Section>
        <Row icon="wifi" title="Don't see it?" detail="Use the same Wi-Fi as your TV" />
      </Section>
    </Page>
  );
}

function SearchBar() {
  const styles = useStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const travel = useSharedValue(0);
  useEffect(() => {
    travel.value = withRepeat(withTiming(1, { duration: 1400 }), -1);
    return () => cancelAnimation(travel);
  }, [travel]);
  const moving = useAnimatedStyle(() => ({ transform: [{ translateX: (travel.value * 1.4 - 0.4) * width }] }));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Searching"
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      style={styles.track}
    >
      <Animated.View style={[styles.bar, moving]} />
    </View>
  );
}

interface CodeFormProps {
  stage: Extract<PairingStage, { kind: 'code' }>;
  pin: string;
  onPin: (value: string) => void;
  onRetry: () => void;
}

function CodeForm({ stage: { device, ready, submitting, error }, pin, onPin, onRetry }: CodeFormProps) {
  const styles = useStyles(makeStyles);
  const colors = useColors();
  const noun = deviceNoun(device);
  return (
    <View style={styles.form}>
      <View style={styles.avatar}><DeviceIcon device={device} size={34} color={colors.onPrimaryContainer} /></View>
      <Text variant="headline" accessibilityRole="header" style={[styles.center, styles.heading]}>
        {ready ? `Enter the code on ${device.name}` : `Pair again with ${device.name}`}
      </Text>
      {ready ? (
        <>
          <CodeBoxes length={codeLength(device)} pin={pin} label={`${noun} pairing code`} onPin={onPin} />
          <Text variant="small" color="onSurfaceVariant" style={styles.center}>
            No code? Press a button on the {noun}'s own remote, then try again.
          </Text>
        </>
      ) : null}
      {error ? <Text color="error" accessibilityLiveRegion="polite" style={styles.center}>{error}</Text> : null}
      {!ready ? (
        <Button label="Try again" accessibilityLabel="Retry pairing" kind="filled" busy={submitting} onPress={onRetry} />
      ) : submitting ? <Spinner /> : null}
    </View>
  );
}

/** Boxes drawn under one see-through field, so the system keyboard types into them. */
function CodeBoxes({ length, pin, label, onPin }: { length: number; pin: string; label: string; onPin: (value: string) => void }) {
  const styles = useStyles(makeStyles);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // autoFocus can run before the window can take focus, leaving the keyboard down.
  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 250);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={styles.boxes}>
      {Array.from({ length }, (_, index) => (
        <View key={index} style={[styles.box, length > 4 ? styles.boxSmall : null, index === pin.length ? styles.boxCurrent : null]}>
          <Text style={styles.digit}>{pin[index] ?? ''}</Text>
        </View>
      ))}
      <TextInput
        ref={input}
        accessibilityLabel={label}
        value={pin}
        onChangeText={onPin}
        // The password keyboard has letters and digits, and suggests nothing.
        keyboardType={length > 4 ? 'visible-password' : 'number-pad'}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={length}
        autoFocus
        caretHidden
        contextMenuHidden
        selectionColor="transparent"
        underlineColorAndroid="transparent"
        style={styles.input}
      />
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  track: { marginTop: 20, marginHorizontal: 8, height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: c.secondaryContainer },
  bar: { width: '40%', height: 4, borderRadius: 2, backgroundColor: c.primary },
  notice: { marginTop: 24 },
  center: { textAlign: 'center' },
  form: { alignItems: 'center', gap: 12, paddingTop: 40, paddingHorizontal: 12 },
  avatar: { width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: c.primaryContainer },
  heading: { marginTop: 6 },
  boxes: { flexDirection: 'row', gap: 8, marginVertical: 14 },
  box: { width: 62, height: 74, borderRadius: 20, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center', backgroundColor: c.well },
  boxSmall: { width: 44, height: 60, borderRadius: 16 },
  boxCurrent: { borderColor: c.primary },
  digit: { fontSize: 32, lineHeight: 40, fontFamily: FONT.semibold },
  // Android still draws transparent text faintly, and TalkBack skips a view with no opacity at all.
  input: { ...StyleSheet.absoluteFill, color: 'transparent', opacity: 0.01 },
});
