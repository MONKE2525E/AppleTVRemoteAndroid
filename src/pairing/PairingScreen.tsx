import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { COLORS } from '../animations/constants';
import { PressableScale } from '../components/PressableScale';
import { DeviceIcon } from '../components/icons/DeviceIcons';
import {
  deviceKind,
  deviceNoun,
  errorCode,
  failureMessage,
  isRokuControlCode,
  plainMessage,
} from '../appletv/deviceKinds';
import { glassButton } from '../components/glassButton';
import { connectOrPair, DevicePicker } from '../components/DevicePicker';
import { NearbyPermissionCard } from '../components/NearbyPermissionCard';
import { RokuControlGuide } from '../components/RokuControlGuide';
import { openSettings } from '../settings/SettingsScreen';
import { useAppleTV } from '../appletv/useAppleTV';
import type { AppleTVDeviceInfo, ConnectionState } from '../appletv/types';

interface PairingScreenProps {
  devices: AppleTVDeviceInfo[];
  connection: ConnectionState;
}

type Stage =
  | { kind: 'browsing' }
  | { kind: 'pin'; device: AppleTVDeviceInfo; submitting: boolean; error: string | null; pairingReady: boolean };

/**
 * First-run discovery + PIN pairing, and the retry/forget path for a failed
 * reconnect. Shown by RemoteScreen whenever there's no live connection --
 * see AppleTVController.kt's submitPin, which connects automatically once
 * pairing succeeds, so this screen just needs to get a PIN entered.
 */
export function PairingScreen({ devices, connection }: PairingScreenProps) {
  const { devices: paired, commands } = useAppleTV();
  const [stage, setStage] = useState<Stage>({ kind: 'browsing' });
  const [pin, setPin] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // A connect() that rejected from the picker without publishing a failed state.
  const [rejected, setRejected] = useState<{ device: AppleTVDeviceInfo; code?: string; error: unknown } | null>(null);
  // Lets the user leave a failed reconnect to pick another TV without forgetting this one.
  const [browseInstead, setBrowseInstead] = useState(false);
  const failedDeviceId = connection.state === 'failed' ? connection.device?.id ?? null : null;
  const mounted = useRef(true);

  useEffect(() => {
    setBrowseInstead(false);
    setActionError(null);
    setRejected(null);
  }, [connection.state, failedDeviceId]);

  useEffect(() => {
    mounted.current = true;
    commands.startDiscovery();
    return () => {
      mounted.current = false;
      commands.stopDiscovery();
    };
  }, [commands]);

  const restartDiscovery = useCallback(() => {
    commands.stopDiscovery();
    commands.startDiscovery();
  }, [commands]);

  const cancelConnecting = useCallback(() => {
    setStage({ kind: 'browsing' });
    setPin('');
    setBusyId(null);
    setRejected(null);
    void commands.cancelConnect();
    commands.startDiscovery();
  }, [commands]);

  const connecting = connection.state === 'connecting';
  useEffect(() => {
    if (!connecting) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      cancelConnecting();
      return true;
    });
    return () => subscription.remove();
  }, [connecting, cancelConnecting]);

  const retryConnect = async (device: AppleTVDeviceInfo) => {
    setBusyId(device.id);
    setActionError(null);
    try {
      await commands.connect(device.id);
      setRejected(null);
    } catch (e) {
      setActionError(failureMessage(errorCode(e), device, e));
      setRejected(current => (current ? { device, code: errorCode(e), error: e } : null));
    } finally {
      setBusyId(null);
    }
  };

  const pick = async (device: AppleTVDeviceInfo) => {
    setRejected(null);
    setBusyId(device.id);
    try {
      const next = await connectOrPair(commands, device, paired.some(d => d.id === device.id), () => mounted.current);
      if (next === 'pin') setStage({ kind: 'pin', device, submitting: false, error: null, pairingReady: true });
    } catch (e) {
      setRejected({ device, code: errorCode(e), error: e });
      commands.startDiscovery();
    } finally {
      setBusyId(null);
    }
  };

  if (connection.state === 'connecting') {
    const { device } = connection;
    const noun = deviceNoun(device);
    return (
      <View style={styles.container}>
        <DeviceIcon kind={deviceKind(device)} size={48} />
        <Text style={styles.title}>Connecting to {device.name}…</Text>
        <ActivityIndicator color={COLORS.icon} />
        <PressableScale accessibilityLabel="Cancel" style={styles.secondaryButton} onPress={cancelConnecting}>
          <Text style={styles.secondaryButtonLabel}>Cancel</Text>
        </PressableScale>
        <PressableScale accessibilityLabel={`Switch ${noun}`} style={styles.secondaryButton} onPress={cancelConnecting}>
          <Text style={styles.secondaryButtonLabel}>Switch {noun}</Text>
        </PressableScale>
      </View>
    );
  }

  // The PIN step wins over a failed state so a speaker's fallback pairing is reachable.
  const failed = connection.state === 'failed' ? connection : null;
  const wrongNetwork = failed?.code === 'WRONG_NETWORK';

  if (stage.kind !== 'pin' && failed && !wrongNetwork && !browseInstead) {
    const { device, reason, canWake, code } = failed;
    const stalePairing = failed.stalePairing || code === 'STALE_PAIRING';
    const noun = deviceNoun(device);
    const rokuCode = isRokuControlCode(code) ? code : null;
    const canRetry = canWake || code === 'UNREACHABLE' || code === 'VPN' || code === 'OTHER';
    const message = actionError ?? failureMessage(stalePairing ? 'STALE_PAIRING' : code, device, reason);
    return (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
        {device && <DeviceIcon kind={deviceKind(device)} size={48} />}
        <Text style={styles.title}>Couldn't connect{device ? ` to ${device.name}` : ''}</Text>
        {rokuCode && device ? (
          <RokuControlGuide code={rokuCode} busy={busyId === device.id} onRetry={() => void retryConnect(device)} />
        ) : (
          <Text style={styles.status}>{message}</Text>
        )}
        {!rokuCode && canRetry && device && (
          <PressableScale
            accessibilityLabel="Retry"
            disabled={busyId != null}
            style={styles.primaryButton}
            onPress={() => retryConnect(device)}
          >
            <Text style={styles.primaryButtonLabel}>{busyId === device.id ? 'Retrying…' : 'Retry'}</Text>
          </PressableScale>
        )}
        <PressableScale
          disabled={busyId != null}
          accessibilityLabel={`Switch ${noun}`}
          style={styles.secondaryButton}
          onPress={async () => {
            setBusyId('__browse_action__');
            setActionError(null);
            try {
              await commands.disconnect();
              setBrowseInstead(true);
              commands.startDiscovery();
            } catch (e) {
              setActionError(plainMessage(e, `Could not stop reconnecting to this ${noun}.`));
            } finally {
              setBusyId(null);
            }
          }}
        >
          <Text style={styles.secondaryButtonLabel}>
            {busyId === '__browse_action__' ? 'Stopping…' : `Switch ${noun}`}
          </Text>
        </PressableScale>
        {device && (
          <PressableScale
            disabled={busyId != null}
            accessibilityLabel={`Forget ${device.name}`}
            style={styles.secondaryButton}
            onPress={async () => {
              setBusyId(device.id);
              try {
                await commands.forgetDevice(device.id);
                commands.startDiscovery();
              } catch (e) {
                setActionError(plainMessage(e, `Could not forget this ${noun}.`));
              } finally {
                setBusyId(null);
              }
            }}
          >
            <Text style={[styles.secondaryButtonLabel, !stalePairing && styles.destructiveLabel]}>
              {busyId === device.id ? 'Working…' : stalePairing ? 'Forget & Re-pair' : `Forget ${device.name}`}
            </Text>
          </PressableScale>
        )}
      </ScrollView>
    );
  }

  if (stage.kind === 'pin') {
    const { device, submitting, error, pairingReady } = stage;
    const submit = async () => {
      setStage({ ...stage, submitting: true, error: null });
      try {
        await commands.submitPin(device.id, pin);
        setPin('');
        setStage({ kind: 'browsing' });
      } catch (e) {
        setPin('');
        setStage({ kind: 'pin', device, submitting: false, pairingReady: false,
          error: plainMessage(e, 'Pairing failed. Try again.') });
      }
    };
    const retry = async () => {
      setPin('');
      setStage({ kind: 'pin', device, submitting: true, pairingReady: false, error: null });
      try {
        await commands.startPairing(device.id);
        setStage({ kind: 'pin', device, submitting: false, pairingReady: true, error: null });
      } catch (e) {
        setStage({ kind: 'pin', device, submitting: false, pairingReady: false,
          error: plainMessage(e, 'Could not start pairing. Try again.') });
      }
    };
    return (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <DeviceIcon kind={deviceKind(device)} size={48} />
        <Text style={styles.title}>{pairingReady ? `Enter the code shown on ${device.name}` : `Pair again with ${device.name}`}</Text>
        {pairingReady ? (
          <>
            <Text style={styles.status}>
              No code? Press a button on the {deviceNoun(device)}'s own remote, then try again.
            </Text>
            <TextInput
              accessibilityLabel={`${deviceNoun(device)} pairing code`}
              value={pin}
              onChangeText={setPin}
              keyboardType="number-pad"
              maxLength={4}
              autoFocus
              style={styles.pinInput}
              placeholder="0000"
              placeholderTextColor={COLORS.textSecondary}
            />
          </>
        ) : null}
        {error && <Text style={styles.error}>{error}</Text>}
        <PressableScale
          style={styles.primaryButton}
          accessibilityLabel={pairingReady ? 'Submit pairing PIN' : 'Retry pairing'}
          disabled={submitting || (pairingReady && pin.length < 4)}
          onPress={pairingReady ? submit : retry}
        >
          {submitting ? <ActivityIndicator color={COLORS.background} /> : <Text style={styles.primaryButtonLabel}>{pairingReady ? 'Pair' : 'Try again'}</Text>}
        </PressableScale>
        <PressableScale
          accessibilityLabel="Cancel pairing"
          disabled={submitting}
          style={styles.secondaryButton}
          onPress={() => {
            commands.cancelPairing(device.id);
            setPin('');
            setStage({ kind: 'browsing' });
            commands.startDiscovery();
          }}
        >
          <Text style={styles.secondaryButtonLabel}>Cancel</Text>
        </PressableScale>
      </ScrollView>
    );
  }

  const rokuRejected = !failed && rejected && isRokuControlCode(rejected.code) ? rejected : null;
  const notice = wrongNetwork
    ? failureMessage('WRONG_NETWORK', failed.device)
    : !failed && rejected && !rokuRejected
      ? failureMessage(rejected.code, rejected.device, rejected.error)
      : null;

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      <Text style={styles.title}>Choose a device</Text>
      {notice ? <Text accessibilityLiveRegion="polite" style={styles.error}>{notice}</Text> : null}
      {rokuRejected && isRokuControlCode(rokuRejected.code) ? (
        <RokuControlGuide
          code={rokuRejected.code}
          busy={busyId === rokuRejected.device.id}
          onRetry={() => void retryConnect(rokuRejected.device)}
        />
      ) : null}
      <NearbyPermissionCard onGranted={restartDiscovery} />
      {devices.length === 0 && (
        <View style={styles.searching}>
          <ActivityIndicator color={COLORS.icon} />
          <Text style={styles.status}>Searching…</Text>
        </View>
      )}
      <DevicePicker devices={devices} busyId={busyId} onPick={pick} labelFor={d => `Pair with ${d.name}`} />
      {failed?.device && !wrongNetwork ? (
        <Pressable
          accessibilityRole="button"
          disabled={busyId != null}
          onPress={() => setBrowseInstead(false)}
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryButtonLabel}>{`Back to ${failed.device.name}`}</Text>
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" onPress={openSettings} style={styles.secondaryButton}><Text style={styles.secondaryButtonLabel}>Settings</Text></Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  container: {
    flexGrow: 1,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 16,
  },
  title: {
    color: COLORS.icon,
    fontSize: 17,
    fontWeight: '600',
    textAlign: 'center',
  },
  status: {
    color: COLORS.textSecondary,
    fontSize: 14,
    textAlign: 'center',
  },
  destructiveLabel: {
    color: '#FF453A',
  },
  error: {
    color: '#FF453A',
    fontSize: 13,
    textAlign: 'center',
  },
  searching: {
    alignItems: 'center',
    gap: 8,
  },
  pinInput: {
    color: COLORS.icon,
    fontSize: 28,
    letterSpacing: 8,
    textAlign: 'center',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.separator,
    minWidth: 140,
    paddingVertical: 8,
  },
  primaryButton: {
    backgroundColor: COLORS.icon,
    paddingHorizontal: 28,
    paddingVertical: 10,
    borderRadius: 20,
    minWidth: 120,
  },
  primaryButtonLabel: {
    color: COLORS.background,
    fontWeight: '600',
    fontSize: 15,
    textAlign: 'center',
  },
  secondaryButton: {
    ...glassButton,
    paddingHorizontal: 28,
    paddingVertical: 10,
    borderRadius: 20,
    minWidth: 120,
  },
  secondaryButtonLabel: {
    color: COLORS.icon,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
});
