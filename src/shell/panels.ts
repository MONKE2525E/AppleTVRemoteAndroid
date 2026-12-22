import { useSyncExternalStore } from 'react';

/** Everything that opens over the remote on a phone, or beside it on a foldable. */
export type Panel = 'apps' | 'devices' | 'add' | 'phoneAudio' | 'group' | 'settings' | 'colour' | 'diagnostics' | 'record';

/** Panels reached from another one go back to it. Opening any other panel starts over. */
const PARENT: Partial<Record<Panel, Panel>> = { add: 'devices', phoneAudio: 'devices', group: 'phoneAudio', colour: 'settings', diagnostics: 'settings', record: 'settings' };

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
/** One step back. */
export const closePanel = () => { if (stack.length) set(stack.slice(0, -1)); };
export const closePanels = () => { if (stack.length) set([]); };

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const usePanel = (): Panel | null => useSyncExternalStore(subscribe, () => stack[stack.length - 1] ?? null);
