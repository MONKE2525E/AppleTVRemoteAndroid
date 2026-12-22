export default {
  getAppInfo: jest.fn(async () => ({
    version: '1.2.0', build: '3', namespace: 'com.privateremote.appletv',
    firstInstallTime: 1000, lastUpdateTime: 1000,
  })),
  getCountryCodes: jest.fn(async () => [] as string[]),
  canInstallPackages: jest.fn(async () => false),
  openInstallSettings: jest.fn(),
  openAppSettings: jest.fn(),
  openApp: jest.fn(),
  canPostLiveUpdates: jest.fn(async () => true),
  openLiveUpdateSettings: jest.fn(),
  getPreference: jest.fn(async (_key: string): Promise<string | null> => null),
  setPreference: jest.fn(),
  getWallpaperPalettes: jest.fn(async (): Promise<object | null> => null),
  clearAnalyticsData: jest.fn(async () => {}),
  setCrashCapture: jest.fn(),
  takePendingCrash: jest.fn(async (): Promise<string | null> => null),
};
