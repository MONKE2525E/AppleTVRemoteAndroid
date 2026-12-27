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


/** HomePods and AirPlay receivers connect over AirPlay 2 rather than Companion Link. */
export function isAirPlayTarget(device: AppleTVDeviceInfo): boolean {
  const kind = deviceKind(device);
  return kind === 'homepod' || kind === 'airplay';
}

/** Devices that only play media: they get volume, play and skip instead of a remote. */
export const isMediaTarget = (device: AppleTVDeviceInfo) => isAirPlayTarget(device) || deviceKind(device) === 'cast';

/** Speakers, but not TVs with AirPlay or Cast built in. A Nest Hub is a speaker that happens to have a screen. */
export const isSpeaker = (device: AppleTVDeviceInfo) =>
  isMediaTarget(device) && (!device.hasScreen || displayKind(device) === 'nest_hub');

/** What to draw. An AirPlay TV connects like a speaker but looks like a TV, and HomePods come in two sizes. */
export type DisplayKind = DeviceKind | 'airplay_tv' | 'homepod_mini' | 'cast_tv' | 'cast_group' | 'google_home' | 'nest_audio' | 'nest_mini' | 'nest_hub';

function castKind(device: AppleTVDeviceInfo): DisplayKind {
  const model = device.model ?? '';
  if (model === 'Google Cast Group') return 'cast_group';
  if (/Hub/.test(model)) return 'nest_hub';
  if (device.hasScreen) return 'cast_tv';
  if (/(Nest|Home) Mini/.test(model)) return 'nest_mini';
  if (/Nest Audio/.test(model)) return 'nest_audio';
  return model === 'Google Home' ? 'google_home' : 'cast';
}
export function displayKind(device: AppleTVDeviceInfo): DisplayKind {
  const kind = deviceKind(device);
  if (kind === 'cast') return castKind(device);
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
  android_tv: 'Google TV or Android TV',
  cast: 'Cast speaker',
  cast_tv: 'Cast TV',
  cast_group: 'Speaker group',
  google_home: 'Google Home',
  nest_audio: 'Nest Audio',
  nest_mini: 'Nest Mini',
  nest_hub: 'Nest Hub',
  fire_tv: 'Fire TV',
};

export const kindLabel = (device: AppleTVDeviceInfo) => KIND_LABELS[displayKind(device)];

/** Google TVs show six letters and digits, the others four digits. */
export const codeLength = (device: AppleTVDeviceInfo) => (deviceKind(device) === 'android_tv' ? 6 : 4);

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
  if (code === 'STALE_PAIRING') return 'This pairing no longer works. Pair again to keep using it.';
  if (code === 'ROKU_CONTROL_DISABLED') return 'Your Roku is blocking control from phones.';
  if (code === 'ROKU_CONTROL_LIMITED') return 'Your Roku only allows limited control from phones.';
  return plainMessage(error, unreachable);
}
