import type { appleTV } from '../appletv/client';
import { deviceKind, errorCode, isAirPlayTarget, isNetworkCode } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';

/**
 * What tapping a discovered device does. Returns 'pin' when the caller has to
 * ask for the pairing code. `alive` stops a late speaker fallback from starting
 * a pairing nobody can see.
 */
export async function connectOrPair(
  commands: typeof appleTV,
  device: AppleTVDeviceInfo,
  paired: boolean,
  alive: () => boolean,
): Promise<'connected' | 'pin'> {
  if (paired || device.paired || deviceKind(device) === 'roku' || deviceKind(device) === 'cast') {
    await commands.connect(device.id);
    return 'connected';
  }
  if (isAirPlayTarget(device)) {
    // HomePods usually accept a PIN-less (transient) AirPlay connection; fall back to PIN pairing.
    try {
      await commands.connect(device.id);
      return 'connected';
    } catch (error) {
      if (isNetworkCode(errorCode(error)) || !alive()) throw error;
    }
  }
  await commands.startPairing(device.id);
  return 'pin';
}
