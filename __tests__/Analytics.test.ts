export {};

const mockClient = {
  fetch: jest.fn(async () => ({ status: 200 })),
  capture: jest.fn(),
  captureException: jest.fn(),
  flush: jest.fn(async () => {}),
};
const mockConstructor = jest.fn<typeof mockClient, [string, Record<string, any>]>(() => ({ ...mockClient }));
jest.mock('posthog-react-native', () => ({ __esModule: true, default: mockConstructor }));

type Analytics = typeof import('../src/analytics/analytics');

const settle = () => new Promise<void>(resolve => setTimeout(() => resolve(), 0));
let prefs: Record<string, string>;
let settings: typeof import('../src/specs/NativeAppSettings').default;

function load(stored: Record<string, string> = {}): Analytics {
  prefs = { ...stored };
  settings = require('../src/specs/NativeAppSettings').default;
  jest.mocked(settings.getPreference).mockImplementation(async key => prefs[key] ?? null);
  jest.mocked(settings.setPreference).mockImplementation((key, value) => { prefs[key] = value; });
  return require('../src/analytics/analytics');
}

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  (globalThis as unknown as { __DEV__: boolean }).__DEV__ = false;
});
afterEach(() => { (globalThis as unknown as { __DEV__: boolean }).__DEV__ = true; });

test.each([
  ['a new or updated install with no answer', {}],
  ['the old default, never turned off', { analyticsOptOut: '0' }],
  ['an opt-out from an older version', { analyticsOptOut: '1' }],
  ['a stored no', { analyticsConsent: 'denied' }],
])('%s creates no client, writes nothing and purges old IDs', async (_name, stored) => {
  const analytics = load(stored);
  await analytics.initAnalytics();
  analytics.track('device_connected', { kind: 'roku' });
  analytics.captureError(new Error('boom'));
  analytics.captureCommandError('volume', { code: 'IOException' });
  await settle();
  expect(mockConstructor).not.toHaveBeenCalled();
  expect(settings.setPreference).not.toHaveBeenCalled();
  expect(settings.clearAnalyticsData).toHaveBeenCalled();
  expect(settings.setCrashCapture).not.toHaveBeenCalledWith(true);
  expect(analytics.isAnalyticsEnabled()).toBe(false);
  await expect(analytics.sendTestError()).rejects.toThrow('Turn on Share analytics');
});

test('the consent migration only reports an answer for a real opt-out', async () => {
  await expect(load({ analyticsOptOut: '1' }).loadConsent()).resolves.toBe('denied');
  jest.resetModules();
  await expect(load({ analyticsOptOut: '0' }).loadConsent()).resolves.toBe('unset');
  jest.resetModules();
  await expect(load({ analyticsConsent: 'granted' }).loadConsent()).resolves.toBe('granted');
});

test('a stored yes starts one client with every optional SDK feature off', async () => {
  const analytics = load({ analyticsConsent: 'granted' });
  await Promise.all([analytics.initAnalytics(), analytics.initAnalytics()]);
  expect(mockConstructor).toHaveBeenCalledTimes(1);
  expect(mockConstructor.mock.calls[0][1]).toMatchObject({
    disableGeoip: true,
    personProfiles: 'never',
    disableRemoteConfig: true,
    disableRemoteFeatureFlags: true,
    disableSurveys: true,
    enableSessionReplay: false,
    captureAppLifecycleEvents: false,
    capturePushNotificationOpened: false,
    capturePushNotificationSubscriptions: false,
    errorTracking: { autocapture: { nativeCrashes: false, uncaughtExceptions: false } },
  });
  expect(settings.setCrashCapture).toHaveBeenLastCalledWith(true);
  expect(settings.clearAnalyticsData).not.toHaveBeenCalled();
});

test('opting out stops sending, blocks storage writes and purges; opting in starts afresh', async () => {
  const analytics = load({ analyticsConsent: 'granted' });
  await analytics.initAnalytics();
  const client = mockConstructor.mock.results[0].value;
  const { customStorage, before_send } = mockConstructor.mock.calls[0][1];

  await client.fetch('https://example.invalid/array/key/config', {});
  expect(mockClient.fetch).not.toHaveBeenCalled();
  await client.fetch('https://example.invalid/batch/', {});
  expect(mockClient.fetch).toHaveBeenCalledTimes(1);
  mockClient.fetch.mockClear();

  analytics.setAnalyticsEnabled(false);
  customStorage.setItem('.posthog-rn.json', '{}');
  expect(prefs['ph_.posthog-rn.json']).toBeUndefined();
  expect(before_send({ event: 'device_connected', properties: {} })).toBeNull();
  await client.fetch('https://example.invalid/batch/', {});
  expect(mockClient.fetch).not.toHaveBeenCalled();
  expect(settings.clearAnalyticsData).toHaveBeenCalled();
  expect(settings.setCrashCapture).toHaveBeenLastCalledWith(false);
  expect(prefs).toMatchObject({ analyticsConsent: 'denied', analyticsOptOut: '1' });
  analytics.track('haptics_changed', { enabled: true });
  await settle();
  expect(mockClient.capture).not.toHaveBeenCalled();

  analytics.setAnalyticsEnabled(true);
  await settle();
  expect(mockConstructor).toHaveBeenCalledTimes(2);
});

test('a slow storage read cannot undo an answer given meanwhile', async () => {
  const analytics = load({ analyticsConsent: 'granted' });
  const starting = analytics.initAnalytics();
  analytics.setAnalyticsEnabled(false);
  await starting;
  expect(analytics.isAnalyticsEnabled()).toBe(false);
  expect(mockConstructor).not.toHaveBeenCalled();
});

test('command errors carry only a category and repeat at most once a minute', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
  const analytics = load({ analyticsConsent: 'granted' });
  await analytics.initAnalytics();
  const send = () => analytics.captureCommandError('setVolume', { code: 'IOException', message: '192.0.2.10 token=secret' });
  send();
  send();
  analytics.captureCommandError('setVolume', { code: 'Timeout' });
  await settle();
  expect(mockClient.captureException).toHaveBeenCalledTimes(2);
  expect(mockClient.captureException.mock.calls[0][0].message).toBe('Remote command failed: IOException');
  now.mockReturnValue(1_060_000);
  send();
  await settle();
  expect(mockClient.captureException).toHaveBeenCalledTimes(3);
  now.mockRestore();
});

test('a stored native crash is sent once as a fatal exception', async () => {
  const analytics = load({ analyticsConsent: 'granted' });
  jest.mocked(settings.takePendingCrash).mockResolvedValueOnce(JSON.stringify([
    { type: 'java.lang.IllegalStateException', value: 'bad', frames: [{ module: 'a.B', function: 'c', lineno: 4 }] },
  ]));
  await analytics.initAnalytics();
  await settle();
  expect(mockClient.capture).toHaveBeenCalledWith('$exception', expect.objectContaining({
    $exception_level: 'fatal',
    $exception_list: [expect.objectContaining({ type: 'java.lang.IllegalStateException' })],
  }));
});

test('development builds report only from the explicit test action', async () => {
  (globalThis as unknown as { __DEV__: boolean }).__DEV__ = true;
  const analytics = load({ analyticsConsent: 'granted' });
  await analytics.initAnalytics();
  expect(mockConstructor).not.toHaveBeenCalled();
  await analytics.sendTestError();
  expect(mockClient.captureException).toHaveBeenCalledWith(expect.any(Error), { source: 'settings_test' });
  expect(mockClient.flush).toHaveBeenCalled();
});
