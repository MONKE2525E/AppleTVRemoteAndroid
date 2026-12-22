import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, Linking, ScrollView, StyleSheet, View } from 'react-native';
import { deviceNoun, errorCode, failureMessage, isRokuControlCode, plainMessage } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo, ConnectionState } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { DeviceIcon } from '../components/icons/DeviceIcons';
import { RokuControlGuide } from '../components/RokuControlGuide';
import { openPanel, usePanel } from '../shell/panels';
import { useColors, useStyles, type Colors } from '../theme/theme';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Spinner } from '../ui/Spinner';
import { Text } from '../ui/Text';

type Failed = Extract<ConnectionState, { state: 'failed' }>;
type Busy = 'retry' | 'forget' | 'leave' | null;

/** What fills the remote's touchpad while no device is connected. */
export function ConnectionMessage({ connection, compact }: { connection: ConnectionState; compact: boolean }) {
  const { commands } = useAppleTV();
  const panel = usePanel();
  // Held here so a retry's error survives the trip through "connecting".
  const [busy, setBusy] = useState<Busy>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const failedId = connection.state === 'failed' ? connection.device?.id : undefined;
  useEffect(() => setActionError(null), [connection.state, failedId]);
  // With something open over the remote, back closes that first.
  const cancellable = connection.state === 'connecting' && panel === null;

  useEffect(() => {
    if (!cancellable) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      void commands.cancelConnect();
      return true;
    });
    return () => subscription.remove();
  }, [cancellable, commands]);

  if (connection.state === 'connected') return null;
  if (connection.state === 'failed') {
    return <FailedMessage {...{ connection, compact, busy, setBusy, actionError, setActionError }} />;
  }
  if (connection.state === 'connecting') {
    return (
      <Message
        compact={compact}
        device={connection.device}
        busy
        title={`Connecting to ${connection.device.name}`}
        actions={<Button label="Cancel" small={compact} onPress={() => void commands.cancelConnect()} />}
      />
    );
  }
  return (
    <Message
      compact={compact}
      title="Choose a device"
      actions={<Button label="Add device" kind="filled" small={compact} onPress={() => openPanel('add')} />}
    />
  );
}

interface FailedProps {
  connection: Failed;
  compact: boolean;
  busy: Busy;
  setBusy: (busy: Busy) => void;
  actionError: string | null;
  setActionError: (error: string | null) => void;
}

function FailedMessage({ connection, compact, busy, setBusy, actionError, setActionError }: FailedProps) {
  const { commands } = useAppleTV();
  const { device, reason, canWake, code } = connection;

  const wrongNetwork = code === 'WRONG_NETWORK';
  const stale = connection.stalePairing || code === 'STALE_PAIRING';
  const rokuCode = device && isRokuControlCode(code) ? code : null;
  const canRetry = !wrongNetwork && (canWake || code === 'UNREACHABLE' || code === 'VPN' || code === 'OTHER');
  const noun = deviceNoun(device);

  const retry = async (target: AppleTVDeviceInfo) => {
    setBusy('retry');
    setActionError(null);
    try {
      await commands.connect(target.id);
    } catch (e) {
      setActionError(failureMessage(errorCode(e), target, e));
    } finally {
      setBusy(null);
    }
  };

  const chooseAnother = async () => {
    // On the wrong network nothing is retrying, and the saved device should reconnect at home.
    if (wrongNetwork) {
      openPanel('devices');
      return;
    }
    setBusy('leave');
    setActionError(null);
    try {
      await commands.disconnect();
      openPanel('devices');
    } catch (e) {
      setActionError(plainMessage(e, `Could not stop reconnecting to this ${noun}.`));
    } finally {
      setBusy(null);
    }
  };

  const pairAgain = async (target: AppleTVDeviceInfo) => {
    setBusy('forget');
    try {
      await commands.forgetDevice(target.id);
      openPanel('add');
    } catch (e) {
      setActionError(plainMessage(e, `Could not forget this ${noun}.`));
    } finally {
      setBusy(null);
    }
  };

  const title = !device
    ? "Couldn't connect"
    : rokuCode
      ? 'Turn on control for this Roku'
      : code === 'UNREACHABLE'
        ? `Can't reach ${device.name}`
        : wrongNetwork
          ? `${device.name} isn't on this Wi-Fi`
          : `Couldn't connect to ${device.name}`;

  return (
    <Message
      compact={compact}
      device={device}
      error={!rokuCode}
      title={title}
      text={rokuCode ? actionError : actionError ?? (wrongNetwork ? `Connect this phone to the same network as your ${noun}.` : failureMessage(stale ? 'STALE_PAIRING' : code, device, reason))}
      actions={
        <>
          {wrongNetwork ? (
            <Button label="Wi-Fi settings" kind="filled" small={compact} onPress={() => void Linking.sendIntent('android.settings.WIFI_SETTINGS').catch(() => {})} />
          ) : null}
          {!rokuCode && canRetry && device ? (
            <Button label="Try again" kind="filled" small={compact} busy={busy === 'retry'} disabled={busy !== null} onPress={() => void retry(device)} />
          ) : null}
          {stale && device ? (
            <Button label="Forget and pair again" small={compact} busy={busy === 'forget'} disabled={busy !== null} onPress={() => void pairAgain(device)} />
          ) : null}
          <Button label="Devices" small={compact} busy={busy === 'leave'} disabled={busy !== null} onPress={() => void chooseAnother()} />
        </>
      }
    >
      {rokuCode && device ? (
        <RokuControlGuide code={rokuCode} busy={busy === 'retry'} onRetry={() => void retry(device)} />
      ) : null}
    </Message>
  );
}

interface MessageProps {
  compact: boolean;
  device?: AppleTVDeviceInfo | null;
  busy?: boolean;
  error?: boolean;
  title: string;
  text?: string | null;
  children?: ReactNode;
  actions: ReactNode;
}

function Message({ compact, device, busy = false, error = false, title, text, children, actions }: MessageProps) {
  const styles = useStyles(makeStyles);
  const colors = useColors();
  const size = compact ? 56 : 88;
  const content = error ? 'onErrorContainer' : 'onSurface';
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={[styles.content, compact ? styles.tight : null]}>
      <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }, error ? styles.avatarError : null]}>
        {device ? <DeviceIcon device={device} size={compact ? 22 : 34} color={colors[content]} /> : <Icon name="settings_remote" size={compact ? 26 : 36} color={content} />}
        {busy ? <View style={styles.ring}><Spinner size={size + 20} stroke={3} /></View> : null}
      </View>
      <Text variant={compact ? 'title' : 'headline'} accessibilityRole="header" style={[styles.center, compact ? styles.titleTight : styles.title]}>{title}</Text>
      {text ? <Text color="onSurfaceVariant" accessibilityLiveRegion="polite" style={[styles.center, styles.text]}>{text}</Text> : null}
      {children}
      <View style={[styles.actions, compact ? styles.actionsTight : null]}>{actions}</View>
    </ScrollView>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  scroll: { flex: 1, alignSelf: 'stretch' },
  content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 24, paddingHorizontal: 28, gap: 6 },
  tight: { paddingVertical: 12, paddingHorizontal: 20, gap: 4 },
  avatar: { alignItems: 'center', justifyContent: 'center', backgroundColor: c.surfaceContainerHigh },
  avatarError: { backgroundColor: c.errorContainer },
  ring: { position: 'absolute', top: -10, left: -10 },
  center: { textAlign: 'center' },
  title: { marginTop: 18 },
  titleTight: { marginTop: 10 },
  text: { maxWidth: 290 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 20 },
  actionsTight: { marginTop: 10 },
});
