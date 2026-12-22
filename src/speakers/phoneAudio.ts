import { useSyncExternalStore } from 'react';
import { NativeEventEmitter, PermissionsAndroid, Platform } from 'react-native';
import { captureCommandError, track } from '../analytics/analytics';
import { deviceKind } from '../appletv/deviceKinds';
import { readJson, writeJson } from '../appletv/persist';
import type { AppleTVDeviceInfo } from '../appletv/types';
import NativePhoneAudio from '../specs/NativePhoneAudio';
import { mixOf, mixSpeaker, rememberVolumes, type Mix, type SpeakerGroup } from './groups';
import { systemOf, type SpeakerSystem } from './receivers';

export type SpeakerState = 'connecting' | 'playing' | 'lost' | 'slow' | 'taken';

/** Mirrors `toWritableMap` in android/app/.../speakers/PhoneAudioModule.kt. */
export interface PhoneAudioState {
  id: string;
  name: string;
  system: SpeakerSystem;
  volume: number;
  /** Playing out loud on the phone as well. */
  onPhone: boolean;
  /** `blocked` means something is playing, but its app doesn't share its sound. */
  sound: 'quiet' | 'playing' | 'blocked';
  speakers: { id: string; volume: number; state: SpeakerState }[];
}

export type Notice = 'taken' | 'lost' | 'failed' | 'no_permission';

interface Snapshot {
  state: PhoneAudioState | null;
  /** What was picked, from the tap until Android has answered. */
  starting: string | null;
  /** Why it isn't playing, until the next try. */
  notice: Notice | null;
  /** Waits for someone to read what Android is about to ask. */
  explaining: Mix | null;
}

/** Android only lets apps have the phone's sound since version 10. */
export const phoneAudioSupported = Platform.OS === 'android' && Number(Platform.Version) >= 29;

let snapshot: Snapshot = { state: null, starting: null, notice: null, explaining: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<Snapshot>) => {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach(listener => listener());
};

/** Quiet enough not to startle anyone. */
export const FIRST_VOLUME = 0.3;
const VOLUMES = 'phone_audio.volumes';
let volumes: Record<string, number> | null = null;
const loadVolumes = async () => (volumes ??= (await readJson<Record<string, number>>(VOLUMES)) ?? {});

/** The volume can also be changed from the notification and with the phone's buttons. */
function remember({ id, volume, speakers }: PhoneAudioState) {
  if (rememberVolumes(id, volume, speakers)) return;
  loadVolumes().then(saved => {
    if (saved[id] === volume) return;
    saved[id] = volume;
    writeJson(VOLUMES, saved);
  }, () => {});
}

function accept(state: PhoneAudioState | null) {
  if (state) remember(state);
  set(state ? { state, starting: null, notice: null } : { state });
}

const emitter = new NativeEventEmitter(NativePhoneAudio as never);
emitter.addListener('phoneAudioChanged', (payload: Object) => accept((payload as { state: PhoneAudioState | null }).state));
emitter.addListener('phoneAudioEnded', (payload: Object) => {
  const { reason } = payload as { reason: 'taken' | 'lost' | 'failed' };
  if (reason === 'failed') captureCommandError('phoneAudio', { code: 'PhoneAudioFailed' });
  set({ notice: reason, starting: null });
});
if (phoneAudioSupported) {
  NativePhoneAudio.getState().then(payload => accept((payload as { state: PhoneAudioState | null }).state), () => {});
}

const RECORD = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;

export async function play(mix: Mix): Promise<void> {
  set({ starting: mix.id, notice: null });
  // The first time, Android's wording needs explaining.
  if (!(await PermissionsAndroid.check(RECORD))) {
    set({ explaining: mix, starting: null });
    return;
  }
  await start(mix);
}

export function answerExplanation(ok: boolean): void {
  const mix = snapshot.explaining;
  set({ explaining: null });
  if (ok && mix) void allowAndStart(mix);
}

async function allowAndStart(mix: Mix) {
  set({ starting: mix.id });
  if ((await PermissionsAndroid.request(RECORD)) !== PermissionsAndroid.RESULTS.GRANTED) {
    set({ starting: null, notice: 'no_permission' });
    return;
  }
  // It works without one, but then the only way to stop is in the app.
  if (Number(Platform.Version) >= 33) await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  await start(mix);
}

async function start(mix: Mix) {
  try {
    if (await NativePhoneAudio.start(mix)) track('phone_audio_started', { system: mix.system, speakers: mix.speakers.length });
    else set({ starting: null });
  } catch (error) {
    captureCommandError('phoneAudio', error);
    set({ starting: null, notice: 'failed' });
  }
}

/** Plays to one speaker, as loud as it was the last time. */
export async function playOn(device: AppleTVDeviceInfo): Promise<void> {
  const system = systemOf(device);
  if (!system) return;
  const saved = await loadVolumes();
  await play({
    id: device.id,
    name: device.name,
    system,
    volume: saved[device.id] ?? FIRST_VOLUME,
    speakers: [mixSpeaker(device, 1)],
  });
}

export const playGroup = (group: SpeakerGroup, receivers: AppleTVDeviceInfo[]) => play(mixOf(group, receivers));

/** Changes who is playing, without asking Android again. */
export const switchTo = (mix: Mix) => { void start(mix); };

/** An Apple TV wants a code before it takes sound from a phone. */
const needsPairing = (device: AppleTVDeviceInfo) => deviceKind(device) === 'apple_tv' && device.paired === false;

/** Why a device can't be played to now, or null when it can. */
export const whyNot = (device: AppleTVDeviceInfo): string | null =>
  needsPairing(device) ? 'Connect to it and choose Set up playback first'
    : device.playsThrough ? `Plays through ${device.playsThrough}. Choose that instead`
      : null;

export const stop = () => NativePhoneAudio.stop();
export const setSpeakerVolume = (speakerId: string, level: number) => NativePhoneAudio.setSpeakerVolume(speakerId, level);
export const retry = (speakerId: string) => NativePhoneAudio.retry(speakerId);
export const setOnPhone = (on: boolean) => NativePhoneAudio.setOnPhone(on);

export const setVolume = (level: number) => NativePhoneAudio.setVolume(level);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const usePhoneAudio = (): Snapshot => useSyncExternalStore(subscribe, () => snapshot);
