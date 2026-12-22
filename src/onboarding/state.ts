import NativeAppSettings from '../specs/NativeAppSettings';
import { loadConsent } from '../analytics/analytics';

const ONBOARDING_KEY = 'onboarding';

/** 'full' for a new install, 'analytics' for an update that has not been asked. */
export type OnboardingFlow = 'full' | 'analytics' | 'none';

export async function loadOnboarding(): Promise<OnboardingFlow> {
  const [stored, consent] = await Promise.all([
    NativeAppSettings.getPreference(ONBOARDING_KEY).catch(() => null),
    loadConsent(),
  ]);
  if (stored === 'done') return 'none';
  if (consent !== 'unset') {
    // Includes people who opted out in an older version: never ask them.
    completeOnboarding();
    return 'none';
  }
  if (stored === 'full') return 'full';
  const info = (await NativeAppSettings.getAppInfo().catch(() => ({}))) as {
    firstInstallTime?: number;
    lastUpdateTime?: number;
  };
  if (info.firstInstallTime !== info.lastUpdateTime) return 'analytics';
  // Remembered so an update in the middle of setup does not skip the rest of it.
  NativeAppSettings.setPreference(ONBOARDING_KEY, 'full');
  return 'full';
}

export function completeOnboarding(): void {
  NativeAppSettings.setPreference(ONBOARDING_KEY, 'done');
}
