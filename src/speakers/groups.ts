import { useSyncExternalStore } from 'react';
import { deviceKind, displayKind } from '../appletv/deviceKinds';
import { readJson, writeJson } from '../appletv/persist';
import type { AppleTVDeviceInfo } from '../appletv/types';
import type { PhoneAudioState } from './phoneAudio';
import { audioPort, systemOf, type SpeakerSystem } from './receivers';

/** What a saved group keeps of a device: enough to draw it, and to reach it before the network has been searched. */
export type GroupSpeaker = Pick<AppleTVDeviceInfo, 'id' | 'name' | 'address' | 'port' | 'model' | 'identifier' | 'kind' | 'hasScreen' | 'airplayPort' | 'airPlay2'> & {
  /** 0 to 1. It plays at this times the group's volume. */
  volume: number;
};

export interface SpeakerGroup {
  id: string;
  name: string;
  /** Every speaker in it uses this one. */
  system: SpeakerSystem;
  volume: number;
  speakers: GroupSpeaker[];
}

/** Mirrors android/app/.../speakers/Mix.kt. */
export interface Mix {
  id: string;
  name: string;
  system: SpeakerSystem;
  /** 0 to 1. A speaker plays at this times its own volume. */
  volume: number;
  speakers: { id: string; address: string; port: number; volume: number; hasScreen: boolean; airPlay2: boolean; appleTv: boolean }[];
}

export const mixSpeaker = (device: AppleTVDeviceInfo, volume: number): Mix['speakers'][number] =>
  ({ id: device.id, address: device.address, port: audioPort(device), volume, hasScreen: device.hasScreen === true, airPlay2: device.airPlay2 !== false, appleTv: deviceKind(device) === 'apple_tv' });

/** Whether a device can join. Groups made in Google Home are left out, because their speakers may already be in this one. */
export const canJoin = (device: AppleTVDeviceInfo, system: SpeakerSystem) =>
  systemOf(device) === system && displayKind(device) !== 'cast_group';

export function toGroupSpeaker({ id, name, address, port, model, identifier, kind, hasScreen, airplayPort, airPlay2 }: AppleTVDeviceInfo, volume = 1): GroupSpeaker {
  return { id, name, address, port, model, identifier, kind, hasScreen, airplayPort, airPlay2, volume };
}

/** Those that are an Apple TV's home theater speakers now, so can't play in a group. */
export const homeTheaterSpeakers = (group: SpeakerGroup, receivers: AppleTVDeviceInfo[]) =>
  group.speakers.flatMap(({ id }) => receivers.filter(device => device.id === id && device.playsThrough));

/**
 * An Apple TV with HomePods as its speakers. Only its own player reaches those,
 * and that can't be kept in time with other speakers.
 */
export const onlyPlaysAlone = (device: AppleTVDeviceInfo, receivers: AppleTVDeviceInfo[]) =>
  deviceKind(device) === 'apple_tv' && receivers.some(({ playsThrough }) => playsThrough === device.name);

/** Why a speaker can't play together with others, or null when it can. */
export function whyAlone(device: AppleTVDeviceInfo, receivers: AppleTVDeviceInfo[]): string | null {
  if (displayKind(device) === 'cast_group') return 'Only plays alone, because it was made in Google Home';
  return onlyPlaysAlone(device, receivers) ? 'Only plays alone, because HomePods are its speakers' : null;
}

/**
 * What plays once `device` joins, or leaves if it was in. A saved group stays as it was saved.
 * Null while the network hasn't said where one of the others is.
 */
export function mixAfter(state: PhoneAudioState, device: AppleTVDeviceInfo, known: AppleTVDeviceInfo[]): Mix | null {
  const group = groups.find(({ id }) => id === state.id);
  const inMix = state.speakers.some(({ id }) => id === device.id);
  const levels = inMix ? state.speakers.filter(({ id }) => id !== device.id) : [...state.speakers, { id: device.id, volume: 1 }];
  const all: AppleTVDeviceInfo[] = [device, ...known, ...(group?.speakers ?? [])];
  const speakers = levels.flatMap(({ id, volume }) => {
    const found = all.find(each => each.id === id);
    return found ? [{ found, volume }] : [];
  });
  if (speakers.length === 0 || speakers.length < levels.length) return null;
  // Without a group, it goes by the first speaker.
  const first = speakers.find(({ found }) => found.id === state.id) ?? speakers[0];
  const added = group ? speakers.filter(({ found }) => !group.speakers.some(({ id }) => id === found.id)).length : speakers.length - 1;
  const name = group?.name ?? first.found.name;
  return {
    id: group?.id ?? first.found.id,
    name: added > 0 ? `${name} + ${added}` : name,
    system: state.system,
    volume: state.volume,
    speakers: speakers.map(({ found, volume }) => mixSpeaker(found, volume)),
  };
}

/** Uses the addresses the network reports now. Saved ones may be old. */
export function mixOf(group: SpeakerGroup, receivers: AppleTVDeviceInfo[]): Mix {
  const elsewhere = new Set(homeTheaterSpeakers(group, receivers).map(device => device.id));
  const here = group.speakers.filter(speaker => systemOf(speaker) === group.system && !elsewhere.has(speaker.id));
  const together = here.filter(speaker => !onlyPlaysAlone(speaker, receivers));
  return {
    id: group.id,
    name: group.name,
    system: group.system,
    volume: group.volume,
    speakers: (together.length > 0 ? together : here.slice(0, 1))
      .map(speaker => mixSpeaker(receivers.find(device => device.id === speaker.id) ?? speaker, speaker.volume)),
  };
}

const KEY = 'phone_audio.groups';
let groups: readonly SpeakerGroup[] = [];
const listeners = new Set<() => void>();
const set = (next: readonly SpeakerGroup[]) => {
  groups = next;
  listeners.forEach(listener => listener());
};
const store = (next: readonly SpeakerGroup[]) => {
  set(next);
  writeJson(KEY, next);
};

const loading = readJson<SpeakerGroup[]>(KEY).then(saved => {
  // One made while this was loading stays.
  if (Array.isArray(saved)) set([...saved.filter(old => !groups.some(group => group.id === old.id)), ...groups]);
});

export async function saveGroup(group: SpeakerGroup): Promise<void> {
  await loading;
  store(groups.some(old => old.id === group.id) ? groups.map(old => (old.id === group.id ? group : old)) : [...groups, group]);
}

export async function deleteGroup(id: string): Promise<void> {
  await loading;
  store(groups.filter(group => group.id !== id));
}

/** Keeps volumes that were changed while playing. False when `id` isn't a group. */
export function rememberVolumes(id: string, volume: number, speakers: readonly { id: string; volume: number }[]): boolean {
  const group = groups.find(candidate => candidate.id === id);
  if (!group) return false;
  const levels = new Map(speakers.map(speaker => [speaker.id, speaker.volume]));
  if (group.volume !== volume || group.speakers.some(speaker => (levels.get(speaker.id) ?? speaker.volume) !== speaker.volume)) {
    const next = { ...group, volume, speakers: group.speakers.map(speaker => ({ ...speaker, volume: levels.get(speaker.id) ?? speaker.volume })) };
    store(groups.map(old => (old.id === id ? next : old)));
  }
  return true;
}

/** Everything with a name in here, so analytics can take the names out of errors. */
export const namedInGroups = () => groups.flatMap(({ name, speakers }) => [{ name }, ...speakers]);

export const newGroupId = () => `group:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const useGroups = () => useSyncExternalStore(subscribe, () => groups);
