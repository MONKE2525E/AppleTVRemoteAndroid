import { NativeEventEmitter } from 'react-native';
import { captureCommandError } from '../analytics/analytics';
import NativeAppleTV from '../specs/NativeAppleTV';
import { forgetGoogleTvSetup } from '../googletv/setup';
import { DEV_FAKE_UI } from './devFakeUi';
import { FAKE_APPS, appleTVStore } from './store';
import type {
  AppInfo,
  AppleTVDeviceInfo,
  CapabilitiesInfo,
  ConnectionState,
  DiagnosticsSnapshot,
  PlaybackInfo,
  RemoteButton,
  TextInputInfo,
} from './types';

// NativeEventEmitter's TS signature wants an object shaped like RN's internal
// (unexported) NativeModule type; our codegen'd TurboModule satisfies it
// structurally (addListener/removeListeners) but isn't declared as one.
const emitter = new NativeEventEmitter(NativeAppleTV as never);

/** Bumped by cancelConnect so a cancelled attempt's rejection is dropped, not shown. */
let attempt = 0;
let cancelPending = false;

function cancellableAttempt(run: () => Promise<unknown>): Promise<void> {
  cancelPending = false;
  const mine = attempt;
  return run().then(
    () => undefined,
    error => {
      if (mine === attempt) throw error;
    },
  );
}

// TEMP DEV-ONLY: native AppleTVService events must not clobber the painted
// fake connected/playback state used for emulator UI work.
if (!DEV_FAKE_UI) {
  // Read before the first screen is drawn, so saved devices never have to appear.
  appleTVStore.setDevices(NativeAppleTV.getSavedDevices() as AppleTVDeviceInfo[]);
  emitter.addListener('savedDevicesChanged', (payload: Object) => {
    appleTVStore.setDevices((payload as { devices: AppleTVDeviceInfo[] }).devices);
  });
  emitter.addListener('commandError', (payload: Object) => {
    const error = payload as { operation: string; code: string };
    captureCommandError(error.operation, error);
  });
  emitter.addListener('devicesChanged', (payload: Object) => {
    const { devices, receivers } = payload as { devices: AppleTVDeviceInfo[]; receivers?: AppleTVDeviceInfo[] };
    appleTVStore.setDiscovered(devices, receivers);
  });
  emitter.addListener('connectionChanged', (payload: Object) => {
    const connection = payload as ConnectionState;
    // Events queued before a cancel reached native must not bring the attempt back.
    if (cancelPending && connection.state !== 'disconnected') return;
    appleTVStore.setConnection(connection);
  });
  emitter.addListener('playbackChanged', (payload: Object | null) => {
    appleTVStore.setPlayback(payload as PlaybackInfo | null);
  });
  emitter.addListener('artworkChanged', (payload: Object) => {
    appleTVStore.setArtwork((payload as { base64: string | null }).base64);
  });
  emitter.addListener('volumeChanged', (payload: Object) => {
    appleTVStore.setVolume((payload as { volume: number | null }).volume);
  });
  emitter.addListener('capabilitiesChanged', (payload: Object) => {
    appleTVStore.setCapabilities(payload as CapabilitiesInfo);
  });
  emitter.addListener('textInputRequested', (payload: Object) => {
    appleTVStore.setTextInput(payload as TextInputInfo);
  });
  emitter.addListener('appsChanged', (payload: Object) => {
    const { deviceId, apps } = payload as { deviceId: string; apps: AppInfo[] };
    appleTVStore.setAppsForDevice(deviceId, apps);
  });
}

/** Outcomes the user already sees on screen; not worth an error report. */
const EXPECTED = new Set([
  'UNREACHABLE', 'WRONG_NETWORK', 'ROKU_CONTROL_DISABLED', 'ROKU_CONTROL_LIMITED', 'STALE_PAIRING', 'VPN', 'CANCELLED', 'LINK_REFUSED', 'NOT_AVAILABLE',
]);

function reportCommandError(operation: string, error: unknown) {
  if (!EXPECTED.has((error as { code?: string } | null)?.code ?? '')) captureCommandError(operation, error);
}

/** Swallow native rejections so a missing TV / unbound service never redboxes the remote UI. */
function soft(promise: Promise<unknown>, operation = 'remote'): Promise<void> {
  return promise.then(
    () => undefined,
    error => { reportCommandError(operation, error); },
  );
}

/** Thin typed wrapper over the native command surface -- see src/specs/NativeAppleTV.ts. */
export const appleTV = {
  startDiscovery: () => {
    if (DEV_FAKE_UI) return;
    NativeAppleTV.startDiscovery();
  },
  stopDiscovery: () => {
    if (DEV_FAKE_UI) return;
    NativeAppleTV.stopDiscovery();
  },

  /** Checks the saved devices against the network once, for a new name or address. */
  refreshSavedDevices: () => {
    if (DEV_FAKE_UI) return;
    NativeAppleTV.refreshSavedDevices();
  },

  startPairing: (deviceId: string) => {
    if (DEV_FAKE_UI) return Promise.resolve();
    return NativeAppleTV.startPairing(deviceId).then(() => undefined);
  },
  submitPin: (deviceId: string, pin: string) => {
    if (DEV_FAKE_UI) {
      return pin.length === 4
        ? Promise.resolve()
        : Promise.reject(new Error('Enter the 4-digit code'));
    }
    return cancellableAttempt(() => NativeAppleTV.submitPin(deviceId, pin));
  },
  cancelPairing: (deviceId: string) => {
    if (DEV_FAKE_UI) return;
    NativeAppleTV.cancelPairing(deviceId);
  },

  startAirPlayPairing: (deviceId: string) => NativeAppleTV.startAirPlayPairing(deviceId),
  submitAirPlayPin: (deviceId: string, pin: string) => NativeAppleTV.submitAirPlayPin(deviceId, pin),

  connect: (deviceId: string) => {
    if (DEV_FAKE_UI) {
      const device = appleTVStore.getSnapshot().devices.find(d => d.id === deviceId);
      if (device) {
        appleTVStore.setConnection({ state: 'connected', device, airplayPaired: true });
      }
      return Promise.resolve();
    }
    return cancellableAttempt(() => NativeAppleTV.connect(deviceId));
  },
  /** Stops the current connection attempt at once. Pairings are kept. */
  cancelConnect: async (): Promise<void> => {
    const mine = ++attempt;
    appleTVStore.setConnection({ state: 'disconnected' });
    if (DEV_FAKE_UI) return;
    cancelPending = true;
    try {
      await NativeAppleTV.cancelConnect();
    } catch (error) {
      reportCommandError('cancelConnect', error);
      await NativeAppleTV.disconnect().catch(fallback => reportCommandError('disconnect', fallback));
    } finally {
      if (mine === attempt) cancelPending = false;
    }
  },
  disconnect: () => {
    if (DEV_FAKE_UI) {
      appleTVStore.setConnection({ state: 'disconnected' });
      return Promise.resolve();
    }
    return NativeAppleTV.disconnect().then(
      () => undefined,
      error => {
        reportCommandError('disconnect', error);
        throw error;
      },
    );
  },
  forgetDevice: (deviceId: string) => {
    appleTVStore.removePairedDevice(deviceId);
    forgetGoogleTvSetup(deviceId);
    if (DEV_FAKE_UI) return Promise.resolve();
    return soft(NativeAppleTV.forgetDevice(deviceId), 'forgetDevice');
  },

  sleep: () => soft(NativeAppleTV.sleep(), 'sleep'),
  wake: (deviceId: string) => soft(NativeAppleTV.wake(deviceId), 'wake'),
  setMuted: (muted: boolean) => soft(NativeAppleTV.setMuted(muted), 'setMuted'),
  setVolume: (level: number) => soft(NativeAppleTV.setVolume(level), 'setVolume'),

  pressButton: (name: RemoteButton) => soft(NativeAppleTV.pressButton(name), 'pressButton'),
  holdButton: (name: RemoteButton) => soft(NativeAppleTV.holdButton(name), 'holdButton'),
  /** Down with the finger, up with the finger. */
  followHold: (name: RemoteButton, down: boolean) => {
    if (down) soft(NativeAppleTV.startHold(name), 'startHold');
    else if (!DEV_FAKE_UI) NativeAppleTV.endHold(name);
  },
  playPause: () => {
    if (DEV_FAKE_UI) {
      appleTVStore.toggleFakePlayback();
      return Promise.resolve();
    }
    return soft(NativeAppleTV.playPause(), 'playPause');
  },
  skipBy: (seconds: number) => soft(NativeAppleTV.skipBy(seconds), 'skipBy'),
  seekTo: (seconds: number) => soft(NativeAppleTV.seekTo(seconds), 'seekTo'),

  touchStart: (x: number, y: number) => {
    if (DEV_FAKE_UI) return;
    NativeAppleTV.touchStart(x, y);
  },
  touchMove: (x: number, y: number) => {
    if (DEV_FAKE_UI) return;
    NativeAppleTV.touchMove(x, y);
  },
  touchEnd: (x: number, y: number) => {
    if (DEV_FAKE_UI) return;
    NativeAppleTV.touchEnd(x, y);
  },

  sendText: (text: string, clearPrevious: boolean) => soft(NativeAppleTV.sendText(text, clearPrevious), 'sendText'),
  sendRokuEdit: (sessionId: string, backspaces: number, text: string) => NativeAppleTV.sendRokuEdit(sessionId, backspaces, text),
  /** Resolves false when the TV couldn't list its apps, so the drawer can offer a retry. */
  loadApps: (): Promise<boolean> => {
    if (DEV_FAKE_UI) {
      appleTVStore.setApps(FAKE_APPS);
      return Promise.resolve(true);
    }
    return NativeAppleTV.loadApps().then(
      () => true,
      error => {
        reportCommandError('loadApps', error);
        return false;
      },
    );
  },
  launchApp: (bundleId: string) => {
    if (DEV_FAKE_UI) return Promise.resolve();
    return soft(NativeAppleTV.launchApp(bundleId), 'launchApp');
  },
  /** Like `launchApp`, for callers that need to know: rejects with LINK_REFUSED when nothing on the TV opens it. */
  openOnTv: (link: string): Promise<void> =>
    NativeAppleTV.launchApp(link).then(
      () => undefined,
      error => {
        reportCommandError('launchApp', error);
        throw error;
      },
    ),

  getDiagnosticsSnapshot: () =>
    NativeAppleTV.getDiagnosticsSnapshot() as Promise<DiagnosticsSnapshot>,
};
