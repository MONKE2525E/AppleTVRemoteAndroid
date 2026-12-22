import { X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { COLORS } from '../animations/constants';
import { useAppleTV } from '../appletv/useAppleTV';
import type { AppleTVDeviceInfo } from '../appletv/types';
import {
  deviceKind,
  deviceNoun,
  errorCode,
  failureMessage,
  isRokuControlCode,
  plainMessage,
} from '../appletv/deviceKinds';
import { connectOrPair, DevicePicker } from './DevicePicker';
import { DeviceIcon } from './icons/DeviceIcons';
import { NearbyPermissionCard } from './NearbyPermissionCard';
import { RokuControlGuide } from './RokuControlGuide';
import { PressableScale } from './PressableScale';

interface AddAppleTvModalProps {
  visible: boolean;
  onClose: () => void;
}

type Stage =
  | { kind: 'searching' }
  | { kind: 'list' }
  | { kind: 'pin'; device: AppleTVDeviceInfo; submitting: boolean; error: string | null; pairingReady: boolean };

export function AddAppleTvModal({ visible, onClose }: AddAppleTvModalProps) {
  const { devices, discovered, commands } = useAppleTV();
  const [stage, setStage] = useState<Stage>({ kind: 'searching' });
  const [pin, setPin] = useState('');

  const pairedIds = useMemo(() => new Set(devices.map(d => d.id)), [devices]);
  const found = discovered.filter(d => !pairedIds.has(d.id));
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const restartDiscovery = useCallback(() => {
    commands.stopDiscovery();
    commands.startDiscovery();
  }, [commands]);

  useEffect(() => {
    if (!visible) {
      setStage({ kind: 'searching' });
      setPin('');
      commands.stopDiscovery();
      return;
    }

    let cancelled = false;
    commands.startDiscovery();
    const timer = setTimeout(() => {
      if (!cancelled) setStage(current => (current.kind === 'searching' ? { kind: 'list' } : current));
    }, 2500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      commands.stopDiscovery();
    };
  }, [visible, commands]);

  useEffect(() => {
    if (visible && found.length > 0) {
      setStage(current => (current.kind === 'searching' ? { kind: 'list' } : current));
    }
  }, [visible, found.length]);

  const close = () => {
    if (stage.kind === 'pin' && stage.submitting) return;
    if (stage.kind === 'pin') commands.cancelPairing(stage.device.id);
    commands.stopDiscovery();
    onClose();
  };

  const [rejected, setRejected] = useState<{ device: AppleTVDeviceInfo; code?: string; error: unknown } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const pickDevice = async (device: AppleTVDeviceInfo) => {
    setRejected(null);
    setBusyId(device.id);
    try {
      const next = await connectOrPair(commands, device, false, () => mounted.current);
      if (next === 'connected') {
        onClose();
        return;
      }
      setPin('');
      setStage({ kind: 'pin', device, submitting: false, error: null, pairingReady: true });
    } catch (e) {
      setRejected({ device, code: errorCode(e), error: e });
    } finally {
      setBusyId(null);
    }
  };

  const submitPin = async () => {
    if (stage.kind !== 'pin') return;
    const { device } = stage;
    setStage({ ...stage, submitting: true, error: null });
    try {
      await commands.submitPin(device.id, pin);
      // Native connection events retain the actual playback-pairing status.
      setPin('');
      onClose();
    } catch (e) {
      setPin('');
      setStage({ kind: 'pin', device, submitting: false, pairingReady: false,
        error: plainMessage(e, 'Pairing failed. Try again.') });
    }
  };

  const retryPairing = async () => {
    if (stage.kind !== 'pin') return;
    const { device } = stage;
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
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <GestureHandlerRootView style={styles.root}>
        <View style={styles.header}>
          <Pressable
            onPress={close}
            disabled={stage.kind === 'pin' && stage.submitting}
            accessibilityLabel="Close"
            hitSlop={12}
            style={styles.closeHit}
          >
            <X size={22} color={COLORS.icon} strokeWidth={2.4} />
          </Pressable>
          <Text style={styles.headerTitle}>Add device</Text>
          <View style={styles.headerSpacer} />
        </View>

        {stage.kind === 'searching' && (
          <View style={styles.center}>
            <NearbyPermissionCard onGranted={restartDiscovery} />
            <ActivityIndicator color={COLORS.icon} />
            <Text style={styles.status}>Searching…</Text>
            <Text style={styles.hint}>Use the same Wi-Fi as your TV.</Text>
          </View>
        )}

        {stage.kind === 'list' && (
          <ScrollView style={styles.flex} contentContainerStyle={styles.body}>
            <NearbyPermissionCard onGranted={restartDiscovery} />
            {rejected && isRokuControlCode(rejected.code) ? (
              <RokuControlGuide
                code={rejected.code}
                busy={busyId === rejected.device.id}
                onRetry={() => void pickDevice(rejected.device)}
              />
            ) : rejected ? (
              <Text style={styles.error}>{failureMessage(rejected.code, rejected.device, rejected.error)}</Text>
            ) : null}
            {found.length === 0 && (
              <Text style={styles.status}>No new devices found. Check your Wi-Fi.</Text>
            )}
            <DevicePicker devices={found} busyId={busyId} onPick={pickDevice} />
          </ScrollView>
        )}

        {stage.kind === 'pin' && (
          <View style={styles.center}>
            <DeviceIcon kind={deviceKind(stage.device)} size={48} />
            <Text style={styles.title}>
              {stage.pairingReady ? `Enter the code on ${stage.device.name}` : `Pair again with ${stage.device.name}`}
            </Text>
            {stage.pairingReady ? (
              <>
                <Text style={styles.hint}>A 4-digit code is shown on the {deviceNoun(stage.device)}.</Text>
                <TextInput
                  accessibilityLabel={`${deviceNoun(stage.device)} pairing code`}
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
            {stage.error ? <Text style={styles.error}>{stage.error}</Text> : null}
            <PressableScale
              accessibilityLabel={stage.pairingReady ? 'Submit pairing PIN' : 'Retry pairing'}
              style={[
                styles.primary,
                stage.submitting || (stage.pairingReady && pin.length < 4) ? styles.primaryDisabled : null,
              ]}
              disabled={stage.submitting || (stage.pairingReady && pin.length < 4)}
              onPress={stage.pairingReady ? submitPin : retryPairing}
            >
              {stage.submitting ? (
                <ActivityIndicator color={COLORS.background} />
              ) : (
                <Text style={styles.primaryLabel}>{stage.pairingReady ? 'Pair' : 'Try again'}</Text>
              )}
            </PressableScale>
            <Pressable
              style={styles.secondary}
              disabled={stage.submitting}
              onPress={() => {
                commands.cancelPairing(stage.device.id);
                setPin('');
                setStage({ kind: 'list' });
              }}
              accessibilityLabel="Back"
            >
              <Text style={styles.secondaryLabel}>Back</Text>
            </Pressable>
          </View>
        )}
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.background,
    paddingTop: 56,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginBottom: 24,
  },
  closeHit: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    color: COLORS.icon,
    fontSize: 17,
    fontWeight: '600',
    textAlign: 'center',
  },
  headerSpacer: {
    width: 44,
  },
  flex: {
    flex: 1,
  },
  body: {
    paddingHorizontal: 20,
    paddingBottom: 40,
    gap: 10,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 28,
    paddingTop: 48,
    gap: 12,
  },
  title: {
    color: COLORS.icon,
    fontSize: 20,
    fontWeight: '600',
    textAlign: 'center',
  },
  status: {
    color: COLORS.textSecondary,
    fontSize: 15,
    textAlign: 'center',
    marginTop: 8,
  },
  hint: {
    color: COLORS.textSecondary,
    fontSize: 13,
    textAlign: 'center',
  },
  pinInput: {
    color: COLORS.icon,
    fontSize: 32,
    letterSpacing: 10,
    textAlign: 'center',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.separator,
    minWidth: 160,
    paddingVertical: 8,
    marginTop: 8,
  },
  error: {
    color: '#FF453A',
    fontSize: 13,
  },
  primary: {
    backgroundColor: COLORS.icon,
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: 20,
    minWidth: 140,
    marginTop: 8,
  },
  primaryDisabled: {
    opacity: 0.35,
  },
  primaryLabel: {
    color: COLORS.background,
    fontWeight: '600',
    fontSize: 16,
    textAlign: 'center',
  },
  secondary: {
    paddingVertical: 10,
  },
  secondaryLabel: {
    color: COLORS.textSecondary,
    fontSize: 16,
  },
});
