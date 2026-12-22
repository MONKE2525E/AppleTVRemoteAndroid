import { useEffect } from 'react';
import { readJson, writeJson } from '../appletv/persist';
import type { AppInfo } from '../appletv/types';
import { createSignal } from './signal';

/** What was learned about one Google TV, which can't list its own apps or inputs. */
export interface GoogleTvSetup {
  /** The HDMI check has been offered, so it isn't offered again by itself. */
  offered?: boolean;
  /** HDMI ports the TV was seen switching to. Empty when it can't, missing until it was checked. */
  inputs?: AppInfo[];
  /** Links of apps the user hid. */
  hidden?: string[];
}

const KEY = 'googleTv.v1:';
const setups = createSignal<Record<string, GoogleTvSetup>>({});
const put = (deviceId: string, setup: GoogleTvSetup) => setups.set({ ...setups.get(), [deviceId]: setup });

export function updateGoogleTvSetup(deviceId: string, patch: GoogleTvSetup) {
  const next = { ...setups.get()[deviceId], ...patch };
  put(deviceId, next);
  writeJson(KEY + deviceId, next);
}

/** A TV that is added back starts over. */
export function forgetGoogleTvSetup(deviceId: string) {
  put(deviceId, {});
  writeJson(KEY + deviceId, {});
}

/** Null until it has been read from storage. */
export function useGoogleTvSetup(deviceId: string | null): GoogleTvSetup | null {
  useEffect(() => {
    if (!deviceId || setups.get()[deviceId]) return;
    void readJson<GoogleTvSetup>(KEY + deviceId).then(stored => {
      if (!setups.get()[deviceId]) put(deviceId, stored ?? {});
    });
  }, [deviceId]);
  const all = setups.use();
  return deviceId ? all[deviceId] ?? null : null;
}
