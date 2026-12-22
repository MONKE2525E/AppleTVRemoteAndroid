import type { AppleTVDeviceInfo, DeviceKind, FailureCode } from './types';

/** Older native builds send no `kind`; infer it from the model string so nothing regresses. */
export function deviceKind(device: AppleTVDeviceInfo): DeviceKind {
  // Some native builds label a Fire TV as apple_tv; its identifier is unambiguous.
  if (device.identifier?.startsWith('firetv:')) return 'fire_tv';
  if (device.kind) return device.kind;
  if (device.identifier?.startsWith('roku:') || device.model?.startsWith('Roku ')) return 'roku';
  if (device.model?.startsWith('AudioAccessory')) return 'homepod';
  return 'apple_tv';
}

/** Whether the app can pair with and drive this device today. */
export function isControllable(device: AppleTVDeviceInfo): boolean {
  if (device.controllable !== undefined) return device.controllable;
  const kind = deviceKind(device);
  return kind === 'apple_tv' || kind === 'roku' || kind === 'fire_tv';
}

/** HomePods and AirPlay receivers connect over AirPlay 2 rather than Companion Link. */
export function isAirPlayTarget(device: AppleTVDeviceInfo): boolean {
  const kind = deviceKind(device);
  return kind === 'homepod' || kind === 'airplay';
}

/** HomePods and other AirPlay speakers, but not TVs with AirPlay built in. */
export const isSpeaker = (device: AppleTVDeviceInfo) => isAirPlayTarget(device) && !device.hasScreen;

/** What to draw. An AirPlay TV connects like a speaker but looks like a TV, and HomePods come in two sizes. */
export type DisplayKind = DeviceKind | 'airplay_tv' | 'homepod_mini';
export function displayKind(device: AppleTVDeviceInfo): DisplayKind {
  const kind = deviceKind(device);
  if (kind === 'airplay' && device.hasScreen) return 'airplay_tv';
  // AudioAccessory1,x and 6,x are the full-size HomePods; 5,x is the mini.
  if (kind === 'homepod' && !/^AudioAccessory[16],/.test(device.model ?? '')) return 'homepod_mini';
  return kind;
}

const KIND_LABELS: Record<DisplayKind, string> = {
  apple_tv: 'Apple TV',
  roku: 'Roku',
  homepod: 'HomePod',
  homepod_mini: 'HomePod mini',
  airplay: 'AirPlay speaker',
  airplay_tv: 'AirPlay TV',
  android_tv: 'Android TV or Chromecast',
  fire_tv: 'Fire TV',
};

export const kindLabel = (device: AppleTVDeviceInfo) => KIND_LABELS[displayKind(device)];

/** What to call a device in a sentence: speakers are never a "TV". */
export const deviceNoun = (device: AppleTVDeviceInfo | null) => (device && isSpeaker(device) ? 'device' : 'TV');

export const errorCode = (error: unknown): string | undefined => (error as { code?: string } | null)?.code;

export const isRokuControlCode = (code: string | undefined): code is 'ROKU_CONTROL_DISABLED' | 'ROKU_CONTROL_LIMITED' =>
  code === 'ROKU_CONTROL_DISABLED' || code === 'ROKU_CONTROL_LIMITED';

/** Failures that pairing with a PIN cannot get around. */
export const isNetworkCode = (code: string | undefined) =>
  code === 'UNREACHABLE' || code === 'WRONG_NETWORK' || code === 'VPN';

/** Native and socket messages ("failed to connect to /10.0.0.2 (port 7000)") are not for people. */
const TECHNICAL = /\d{1,3}(\.\d{1,3}){3}|Exception|\bjava\.|\bE[A-Z]{4,}\b|\b[A-Z]+_[A-Z_]+\b|\bport \d/;

export function plainMessage(error: unknown, fallback: string): string {
  const message = typeof error === 'string' ? error : (error as { message?: string } | null)?.message;
  if (!message || !/^[A-Z]/.test(message) || !message.includes(' ') || TECHNICAL.test(message)) return fallback;
  return message;
}

/** The one sentence shown for a failed connection. */
export function failureMessage(code: FailureCode | string | undefined, device: AppleTVDeviceInfo | null, error?: unknown): string {
  const noun = deviceNoun(device);
  const unreachable = "Check that it's on and on the same Wi-Fi as this phone.";
  if (code === 'WRONG_NETWORK') return `Your ${noun} isn't on this Wi-Fi network.`;
  if (code === 'UNREACHABLE') return unreachable;
  if (code === 'VPN') return `A VPN on this phone may be blocking your ${noun}. Turn it off or exclude this app, then try again.`;
  if (code === 'STALE_PAIRING') return 'This pairing no longer works. Forget it, then pair again.';
  if (code === 'ROKU_CONTROL_DISABLED') return 'Your Roku is blocking control from phones.';
  if (code === 'ROKU_CONTROL_LIMITED') return 'Your Roku only allows limited control from phones.';
  return plainMessage(error, unreachable);
}

/** Maps native transfer failures (see README "AirPlay targets") to a sentence a person can act on. */
export function transferErrorMessage(error: unknown): string {
  const code = errorCode(error);
  if (code === 'TRANSFER_UNSUPPORTED') return "Moving playback to another device isn't available yet.";
  if (code === 'UNKNOWN_TARGET') return "That device isn't available anymore. Try again in a moment.";
  if (code === 'TARGET_UNSUPPORTED') return "This app can't control that device yet.";
  if (code === 'TARGET_UID_UNAVAILABLE') return "That device didn't say how to route audio to it.";
  if (code === 'MRP_NOT_CONNECTED') return 'Turn on playback details for this device first (Settings).';
  if (code === 'ROUTING_TIMEOUT') return "The device didn't confirm the move. Check that it's on and nearby.";
  if (code === 'ROUTING_FAILED') return 'The device refused to take over playback.';
  return plainMessage(error, 'Could not move playback. Try again.');
}
