import { useSyncExternalStore } from 'react';
import type { AppleTVDeviceInfo } from '../appletv/types';

/** Everything that opens over the remote on a phone, or beside it on a foldable. */
export type Panel = 'apps' | 'devices' | 'add' | 'phoneAudio' | 'group' | 'settings' | 'colour' | 'diagnostics' | 'tour';

/** Panels reached from another one go back to it. Opening any other panel starts over. */
const PARENT: Partial<Record<Panel, Panel>> = { add: 'devices', phoneAudio: 'devices', group: 'phoneAudio', colour: 'settings', diagnostics: 'settings', tour: 'settings' };

let stack: readonly Panel[] = [];
const listeners = new Set<() => void>();
const set = (next: readonly Panel[]) => {
  stack = next;
  listeners.forEach(listener => listener());
};

export const openPanel = (panel: Panel) => {
  if (stack[stack.length - 1] === panel) return;
  const parent = PARENT[panel];
  set(parent && stack[stack.length - 1] === parent ? [...stack, panel] : [panel]);
};
let pairNext: AppleTVDeviceInfo | null = null;
/** Opens the add panel, which asks for this device's code at once. */
export const openPairing = (device: AppleTVDeviceInfo) => {
  pairNext = device;
  if (stack[stack.length - 1] === 'add') set([...stack]);
  else openPanel('add');
};
/** The add panel has started on it. */
export const pairingTaken = () => { pairNext = null; };
/** One step back. */
export const closePanel = () => { if (stack.length) set(stack.slice(0, -1)); };
/** The tour ends by itself, so Back or Close at that moment must not also close Settings behind it. */
export const closeTour = () => { if (stack[stack.length - 1] === 'tour') closePanel(); };
export const closePanels = () => { if (stack.length) set([]); };

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const usePanel = (): Panel | null => useSyncExternalStore(subscribe, () => stack[stack.length - 1] ?? null);
export const usePairNext = (): AppleTVDeviceInfo | null => useSyncExternalStore(subscribe, () => pairNext);
