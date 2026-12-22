import { isSpeaker } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';

/** TVs first, then speakers. Empty sections are left out. */
export function deviceSections(devices: AppleTVDeviceInfo[]) {
  return [
    { title: 'TVs', devices: devices.filter(d => !isSpeaker(d)) },
    { title: 'Speakers', devices: devices.filter(isSpeaker) },
  ].filter(section => section.devices.length > 0);
}
