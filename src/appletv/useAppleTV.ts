import { useSyncExternalStore } from 'react';
import { appleTV } from './client';
import { appleTVStore, type AppleTVState } from './store';

/** Read-only snapshot of native Apple TV state, plus the typed command client. */
export function useAppleTV(): AppleTVState & { commands: typeof appleTV } {
  // Release builds load a module when it is first used, and loading this one reads the saved devices.
  // After the snapshot, the first screen would be drawn as if there were none.
  const commands = appleTV;
  const state = useSyncExternalStore(appleTVStore.subscribe, appleTVStore.getSnapshot);
  return { ...state, commands };
}
