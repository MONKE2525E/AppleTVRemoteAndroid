import type { DeviceKind, RemoteButton } from '../appletv/types';

/**
 * Buttons besides OK that do something when held on the TV's own remote, and that the TV takes a real hold for.
 * Every other button is an ordinary press however long it is held.
 */
const HOLDS: Partial<Record<DeviceKind, readonly RemoteButton[]>> = {
  // Control Center, the Home Screen, and where the sound plays.
  apple_tv: ['HOME', 'MENU', 'PLAY_PAUSE'],
  // Quick settings, whatever the app does with it, and the power menu.
  android_tv: ['HOME', 'MENU', 'POWER'],
  // The quick menu.
  fire_tv: ['HOME'],
};

export const canHold = (kind: DeviceKind | null, button: RemoteButton) => (kind && HOLDS[kind]?.includes(button)) || false;
