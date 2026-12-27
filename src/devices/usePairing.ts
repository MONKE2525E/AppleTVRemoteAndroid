import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { codeLength, deviceNoun, errorCode, failureMessage, plainMessage } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { pairingTaken, usePairNext } from '../shell/panels';
import { connectOrPair } from './connectOrPair';

const SEARCH_MS = 2500;

export type PairingStage =
  | { kind: 'list' }
  | { kind: 'code'; device: AppleTVDeviceInfo; submitting: boolean; ready: boolean; error: string | null };

export interface Rejection {
  device: AppleTVDeviceInfo;
  code?: string;
  message: string;
}

/** Discovery, pairing and connecting for a device that is not saved yet, or whose pairing stopped working. */
export function usePairing(onDone: () => void) {
  const { devices, discovered, connection, commands } = useAppleTV();
  const [stage, setStage] = useState<PairingStage>({ kind: 'list' });
  const [pin, setPin] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejected, setRejected] = useState<Rejection | null>(null);
  const [searching, setSearching] = useState(true);
  const mounted = useRef(true);
  const picking = useRef(false);
  const submitting = useRef(false);
  /** The device whose code is being asked for. */
  const pairing = useRef<string | null>(null);

  const found = useMemo(() => {
    const saved = new Set(devices.map(d => d.id));
    return discovered.filter(d => !saved.has(d.id));
  }, [devices, discovered]);

  useEffect(() => {
    mounted.current = true;
    commands.startDiscovery();
    const timer = setTimeout(() => setSearching(false), SEARCH_MS);
    return () => {
      mounted.current = false;
      clearTimeout(timer);
      commands.stopDiscovery();
      if (pairing.current && !submitting.current) commands.cancelPairing(pairing.current);
    };
  }, [commands]);

  const restartDiscovery = useCallback(() => {
    commands.stopDiscovery();
    commands.startDiscovery();
  }, [commands]);

  const pick = async (device: AppleTVDeviceInfo, pairAgain = false) => {
    if (picking.current) return;
    picking.current = true;
    setRejected(null);
    setBusyId(device.id);
    const alive = () => mounted.current;
    try {
      // Choosing another device ends the automatic reconnect to the failed one.
      if (connection.state === 'failed' && connection.code !== 'WRONG_NETWORK' && connection.device?.id !== device.id) {
        try {
          await commands.disconnect();
        } catch (e) {
          if (alive()) {
            setRejected({ device, message: plainMessage(e, `Could not stop reconnecting to the other ${deviceNoun(connection.device)}.`) });
          }
          return;
        }
        if (!alive()) return;
      }
      const next = pairAgain
        ? await commands.startPairing(device.id).then(() => 'pin' as const)
        : await connectOrPair(commands, device, false, alive);
      if (!alive()) {
        if (next === 'pin') commands.cancelPairing(device.id);
        return;
      }
      if (next === 'connected') {
        onDone();
        return;
      }
      pairing.current = device.id;
      setPin('');
      setStage({ kind: 'code', device, submitting: false, ready: true, error: null });
    } catch (e) {
      if (alive()) {
        const code = errorCode(e);
        setRejected({ device, code, message: failureMessage(code, device, e) });
        commands.startDiscovery();
      }
    } finally {
      picking.current = false;
      if (alive()) setBusyId(null);
    }
  };

  const pickRef = useRef(pick);
  pickRef.current = pick;
  const pairNext = usePairNext();
  useEffect(() => {
    if (!pairNext) return;
    pairingTaken();
    void pickRef.current(pairNext, true);
  }, [pairNext]);

  const submit = async (device: AppleTVDeviceInfo, code: string) => {
    if (submitting.current) return;
    submitting.current = true;
    setStage({ kind: 'code', device, submitting: true, ready: true, error: null });
    try {
      // Native connection events carry the playback-pairing status.
      await commands.submitPin(device.id, code);
      if (!mounted.current) return;
      pairing.current = null;
      setPin('');
      setStage({ kind: 'list' });
      onDone();
    } catch (e) {
      if (!mounted.current) return;
      setPin('');
      setStage({ kind: 'code', device, submitting: false, ready: false, error: plainMessage(e, 'Pairing failed. Try again.') });
    } finally {
      submitting.current = false;
    }
  };

  const enterPin = (value: string) => {
    if (stage.kind !== 'code' || submitting.current) return;
    const length = codeLength(stage.device);
    const code = value.replace(length === 6 ? /[^0-9a-f]/gi : /\D/g, '').slice(0, length).toUpperCase();
    setPin(code);
    if (code.length === length) void submit(stage.device, code);
  };

  const retryPairing = async () => {
    if (stage.kind !== 'code' || submitting.current) return;
    const { device } = stage;
    submitting.current = true;
    setPin('');
    setStage({ kind: 'code', device, submitting: true, ready: false, error: null });
    try {
      await commands.startPairing(device.id);
      if (!mounted.current) commands.cancelPairing(device.id);
      else setStage({ kind: 'code', device, submitting: false, ready: true, error: null });
    } catch (e) {
      if (mounted.current) {
        setStage({ kind: 'code', device, submitting: false, ready: false, error: plainMessage(e, 'Could not start pairing. Try again.') });
      }
    } finally {
      submitting.current = false;
    }
  };

  const cancelPairing = useCallback(() => {
    if (!pairing.current || submitting.current) return;
    commands.cancelPairing(pairing.current);
    pairing.current = null;
    setPin('');
    setStage({ kind: 'list' });
    commands.startDiscovery();
  }, [commands]);

  return { stage, pin, found, busyId, rejected, searching, pick, enterPin, retryPairing, cancelPairing, restartDiscovery };
}
