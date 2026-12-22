/** Runs the real SDK against a fake network to check what would actually be sent. */
export {};

declare const Buffer: { from(data: ArrayBuffer): Uint8Array };
declare const process: { env: Record<string, string | undefined>; stdout: { write(text: string): void } };

const bodies: any[] = [];
const urls: string[] = [];
const prefs: Record<string, string> = {};

beforeAll(() => {
  (globalThis as unknown as { __DEV__: boolean }).__DEV__ = false;
  globalThis.fetch = jest.fn(async (url: string, options: { body?: unknown }) => {
    urls.push(url);
    bodies.push(options.body);
    return { status: 200, text: async () => '', json: async () => ({}) };
  }) as unknown as typeof fetch;
});
afterAll(() => { (globalThis as unknown as { __DEV__: boolean }).__DEV__ = true; });

const wait = (ms = 300) => new Promise<void>(resolve => setTimeout(() => resolve(), ms));

async function decode(body: unknown): Promise<any> {
  if (typeof body === 'string') return JSON.parse(body);
  const bytes = Buffer.from(await (body as { arrayBuffer(): Promise<ArrayBuffer> }).arrayBuffer());
  return JSON.parse(require('zlib').gunzipSync(bytes).toString());
}

test('nothing before opt-in, only allowlisted data after, nothing after opt-out', async () => {
  const settings = require('../src/specs/NativeAppSettings').default;
  settings.getPreference.mockImplementation(async (key: string) => prefs[key] ?? null);
  settings.setPreference.mockImplementation((key: string, value: string) => { prefs[key] = value; });
  const analytics = require('../src/analytics/analytics');

  await analytics.initAnalytics();
  analytics.track('device_connected', { kind: 'roku' });
  await wait();
  expect(urls).toEqual([]);
  expect(Object.keys(prefs)).toEqual([]);

  const errorUtils = (globalThis as unknown as { ErrorUtils: {
    getGlobalHandler: () => (error: Error, isFatal: boolean) => void;
    setGlobalHandler: (handler: (error: Error, isFatal: boolean) => void) => void;
  } }).ErrorUtils;
  let storedAtExit = '';
  const reactNative = jest.fn(() => { storedAtExit = JSON.stringify(prefs); });
  errorUtils.setGlobalHandler(reactNative);

  analytics.setAnalyticsEnabled(true);
  await wait();
  analytics.track('device_connected', { kind: 'roku' });
  await require('../src/speakers/groups').saveGroup({
    id: 'group:1', name: 'Attic party', system: 'cast', volume: 1,
    speakers: [{ id: 'x', name: 'Moon lamp', address: '192.0.2.10', port: 8009, model: null, identifier: null, kind: 'cast', volume: 1 }],
  });
  analytics.captureError(new Error('Attic party: Moon lamp failed to connect to /192.0.2.10:49153'), { operation: 'connect' });
  await wait(1000);

  expect(urls.length).toBeGreaterThan(0);
  expect(urls).toEqual(urls.map(() => 'https://us.i.posthog.com/batch/'));
  const sent = (await Promise.all(bodies.map(decode))).flatMap(body => body.batch);
  if (process.env.PRINT_EVENTS) process.stdout.write(JSON.stringify(sent, null, 2));
  expect(sent.map(event => event.event).sort()).toEqual(['$exception', 'device_connected']);
  expect(JSON.stringify(sent)).not.toMatch(/192\.0\.2|Attic|Moon lamp|\$device_name|\$device_model|\$screen|\$locale|\$timezone|\$session_id/);
  for (const event of sent) expect(event.properties.$ip).toBe('0.0.0.0');

  // Offline fatal error: the report must be on disk before React Native's handler runs.
  jest.mocked(globalThis.fetch).mockImplementation(() => Promise.reject(new TypeError('Network request failed')));
  errorUtils.getGlobalHandler()(new Error('fatal in test'), true);
  await wait(2000);
  expect(reactNative).toHaveBeenCalledTimes(1);
  expect(storedAtExit).toContain('fatal in test');

  analytics.setAnalyticsEnabled(false);
  const count = urls.length;
  analytics.track('device_connected', { kind: 'roku' });
  analytics.captureError(new Error('after'));
  await wait();
  expect(urls.length).toBe(count);
});
