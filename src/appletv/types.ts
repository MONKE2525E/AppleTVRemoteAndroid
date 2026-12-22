/** Mirrors android/app/.../appletv/Bridging.kt -- keep both sides in sync by hand. */

export type DeviceKind = 'apple_tv' | 'roku' | 'homepod' | 'airplay' | 'android_tv' | 'fire_tv' | 'cast';

export interface AppleTVDeviceInfo {
  id: string;
  name: string;
  address: string;
  port: number;
  model: string | null;
  identifier: string | null;
  kind?: DeviceKind;
  /** An AirPlay or Cast receiver that shows video, so it is a TV rather than a speaker. */
  hasScreen?: boolean;
  /** Where sound goes. `port` belongs to the remote control, which an Apple TV keeps apart. */
  airplayPort?: number;
  /** False when it only speaks the original AirPlay. */
  airPlay2?: boolean;
  /** The Apple TV this HomePod is a home theater speaker of. It only takes sound through it. */
  playsThrough?: string | null;
  /** Whether this phone holds credentials for it, so it can connect without a PIN. */
  paired?: boolean;
}

/** Why a connection or command failed. Older native builds send none. */
export type FailureCode =
  | 'UNREACHABLE'
  | 'WRONG_NETWORK'
  | 'ROKU_CONTROL_DISABLED'
  | 'ROKU_CONTROL_LIMITED'
  | 'STALE_PAIRING'
  | 'VPN'
  | 'LINK_REFUSED'
  | 'OTHER';

export type ConnectionState =
  | { state: 'disconnected' }
  | { state: 'connecting'; device: AppleTVDeviceInfo }
  | { state: 'connected'; device: AppleTVDeviceInfo; airplayPaired: boolean; rokuSession?: string | null }
  | {
      state: 'failed';
      device: AppleTVDeviceInfo | null;
      reason: string;
      stalePairing: boolean;
      canWake: boolean;
      code?: FailureCode;
    };

export type PlaybackState = 'unknown' | 'playing' | 'paused' | 'stopped' | 'interrupted' | 'seeking';

export interface PlaybackInfo {
  title: string | null;
  artist: string | null;
  album: string | null;
  appName: string | null;
  playbackState: PlaybackState;
  duration: number | null;
  elapsedTime: number | null;
  /** When this reached the app, by Date.now(). Set by the store. */
  receivedAt?: number;
}

export interface CapabilitiesInfo {
  play: boolean;
  pause: boolean;
  nextTrack: boolean;
  previousTrack: boolean;
  volume: boolean;
  skipForward: boolean;
  skipBackward: boolean;
}

export interface TextInputInfo {
  current: string | null;
  focused: boolean;
}

export interface AppInfo {
  name: string;
  bundleId: string;
  /** Set when the TV itself says where the picture is. */
  iconUri?: string;
  /** The Apple bundle id to look its picture up by, when `bundleId` is something else. */
  artId?: string;
}

export interface DiagnosticsSnapshot {
  connected: boolean;
  currentDeviceName: string | null;
  discoveredDeviceCount: number;
  reconnectCount: number;
  mrpConnected: boolean;
  touchEventsReceived: number;
  touchEventsSent: number;
  touchEventsCoalesced: number;
  /** From Media3PlaybackAdapter.kt -- the session is a projection of AppleTVController's state, not a second state machine. */
  media3Active: boolean;
  media3PlayWhenReady: boolean;
  playbackForeground?: boolean;
  playbackForegroundDeferred?: boolean;
  liveUpdateError?: string | null;
  notificationsEnabled?: boolean;
  systemMediaNotification?: boolean;
  liveUpdatesSupported?: boolean;
  liveUpdatesAllowed?: boolean;
  liveUpdatePromoted?: boolean;
}

export type RemoteButton =
  | 'UP'
  | 'DOWN'
  | 'LEFT'
  | 'RIGHT'
  | 'MENU'
  | 'BACK'
  | 'BACKSPACE'
  | 'SELECT'
  | 'POWER'
  | 'HOME'
  | 'TV'
  | 'REWIND'
  | 'NEXT'
  | 'PREVIOUS'
  | 'FAST_FORWARD'
  | 'PLAY_PAUSE'
  | 'VOLUME_UP'
  | 'VOLUME_DOWN'
  | 'SIRI'
  | 'SCREENSAVER'
  | 'SLEEP'
  | 'WAKE'
  | 'GUIDE'
  | 'CHANNEL_UP'
  | 'CHANNEL_DOWN'
  | 'PAGE_UP'
  | 'PAGE_DOWN';
