import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/** Special-access status, app-settings shortcuts, and tiny persisted preferences. */
export interface Spec extends TurboModule {
  /** version, build, namespace, firstInstallTime and lastUpdateTime. */
  getAppInfo(): Promise<Object>;
  /** Lowercase ISO country codes from the mobile network, SIM, then locale; may be empty. */
  getCountryCodes(): Promise<string[]>;
  canInstallPackages(): Promise<boolean>;
  openInstallSettings(): void;
  openAppSettings(): void;
  /** Shows the whole app, from the mini remote. */
  openApp(): void;
  canPostLiveUpdates(): Promise<boolean>;
  openLiveUpdateSettings(): void;
  getPreference(key: string): Promise<string | null>;
  setPreference(key: string, value: string): void;
  /** Material You shades by palette, or null below Android 12. See src/theme/wallpaper.ts. */
  getWallpaperPalettes(): Promise<Object | null>;
  /** Deletes stored analytics IDs, queues and crash records. */
  clearAnalyticsData(): Promise<void>;
  /** Records uncaught Java and Kotlin exceptions while enabled. */
  setCrashCapture(enabled: boolean): void;
  /** Returns and removes the recorded crash, as JSON. */
  takePendingCrash(): Promise<string | null>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('AppSettings');
