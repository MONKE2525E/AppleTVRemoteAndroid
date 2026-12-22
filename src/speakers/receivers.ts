import { deviceKind } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';

/** Speakers of different systems can't be kept in time with each other, so nothing ever mixes them. */
export type SpeakerSystem = 'airplay' | 'cast';

export const SYSTEM_NAMES: Record<SpeakerSystem, string> = { airplay: 'AirPlay', cast: 'Google Cast' };

/** How a device takes sound, or null when it can't. */
export function systemOf(device: AppleTVDeviceInfo): SpeakerSystem | null {
  switch (deviceKind(device)) {
    case 'cast': return 'cast';
    case 'homepod': case 'airplay': case 'apple_tv': return 'airplay';
    default: return null;
  }
}

/**
 * Everything that can play sound, once each: what is on the network now, then saved devices that haven't answered yet.
 * A saved device only knows whether its remote is paired, which says nothing about sound.
 */
export function speakersOf(system: SpeakerSystem, receivers: AppleTVDeviceInfo[], saved: AppleTVDeviceInfo[]): AppleTVDeviceInfo[] {
  const byId = new Map<string, AppleTVDeviceInfo>();
  for (const device of [...receivers, ...saved.map(device => ({ ...device, paired: undefined }))]) if (!byId.has(device.id)) byId.set(device.id, device);
  return [...byId.values()]
    .filter(device => systemOf(device) === system)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const audioPort = (device: AppleTVDeviceInfo) => (deviceKind(device) === 'cast' ? device.port : device.airplayPort ?? 7000);
