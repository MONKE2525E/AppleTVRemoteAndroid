import { useRef } from 'react';
import type { AppleTVDeviceInfo } from '../appletv/types';
import { AirPlayCode } from '../components/AirPlayCode';

interface SoundCodeProps {
  /** The TV to ask, or null when there is nothing to ask. */
  device: AppleTVDeviceInfo | null;
  onClose: () => void;
  onPaired: (device: AppleTVDeviceInfo) => void;
}

/** Asks for the code a TV wants before it plays the phone's sound. */
export function SoundCode({ device, onClose, onPaired }: SoundCodeProps) {
  // Keeps the name up while the dialog closes.
  const last = useRef(device);
  if (device) last.current = device;
  const shown = last.current;
  if (!shown) return null;
  return (
    <AirPlayCode
      visible={device !== null}
      deviceId={shown.id}
      icon="speaker"
      title={`Play sound on ${shown.name}`}
      onClose={onClose}
      onPaired={() => onPaired(shown)}
    >
      Enter the AirPlay code shown on your TV. You only do this once, and it isn't the code you used for the remote.
    </AirPlayCode>
  );
}
