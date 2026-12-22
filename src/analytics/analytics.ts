import { Platform } from 'react-native';
import type PostHog from 'posthog-react-native';
import NativeAppSettings from '../specs/NativeAppSettings';
import { appleTVStore } from '../appletv/store';
import { namedInGroups } from '../speakers/groups';
import { sanitizeEvent, type AppFacts, type OutgoingEvent } from './sanitize';

/** Write-only project token: safe to ship in a public app. */
const POSTHOG_TOKEN = 'phc_CKAEbYevG6UNu4WCcG9bd7HUKaHZBamg8BNqfM8rsfCv';
const POSTHOG_HOST = 'https://us.i.posthog.com';
const CONSENT_KEY = 'analyticsConsent';
/** Written by versions up to 1.x, where reporting was on unless turned off. */
const LEGACY_OPT_OUT_KEY = 'analyticsOptOut';
const COMMAND_ERROR_INTERVAL_MS = 60_000;

export type Consent = 'granted' | 'denied' | 'unset';

interface Session {
  client: PostHog;
  stop: () => void;
}

let consent: Consent = 'unset';
/** Set once the person answers, so a slower storage read cannot overwrite the answer. */
let answered = false;
let loading: Promise<Consent> | undefined;
let starting: Promise<void> | undefined;
let session: Session | undefined;
let purging: Promise<void> = Promise.resolve();
const commandErrors = new Map<string, number>();

/** Removes IDs, queued events and crash records, including those of older versions. */
function purge(): Promise<void> {
  purging = (async () => {
    NativeAppSettings.setCrashCapture(false);
    await NativeAppSettings.clearAnalyticsData();
  })().catch(error => { console.warn('Could not clear analytics data', error); });
  return purging;
}

export function loadConsent(): Promise<Consent> {
  loading ??= (async () => {
    const [stored, legacy] = await Promise.all(
      [CONSENT_KEY, LEGACY_OPT_OUT_KEY].map(key => NativeAppSettings.getPreference(key).catch(() => null)),
    );
    if (!answered) {
      consent = stored === 'granted' || stored === 'denied' ? stored : legacy === '1' ? 'denied' : 'unset';
      if (consent !== 'granted') await purge();
    }
    return consent;
  })();
  return loading;
}

function knownDevices() {
  const { devices, discovered, receivers, connection } = appleTVStore.getSnapshot();
  const current = 'device' in connection && connection.device ? [connection.device] : [];
  return [...devices, ...discovered, ...receivers, ...current, ...namedInGroups()];
}

function createSession(app: AppFacts): Session {
  // Loaded only after consent, so the SDK cannot run anything before it.
  const Client = (require('posthog-react-native') as typeof import('posthog-react-native')).default;
  let live = true;
  const client = new Client(POSTHOG_TOKEN, {
    host: POSTHOG_HOST,
    flushAt: 1,
    disableGeoip: true,
    personProfiles: 'never',
    setDefaultPersonProperties: false,
    captureAppLifecycleEvents: false,
    disableRemoteConfig: true,
    disableRemoteFeatureFlags: true,
    preloadFeatureFlags: false,
    disableSurveys: true,
    enableSessionReplay: false,
    // Any of these starts the native SDK, whose events skip before_send.
    capturePushNotificationOpened: false,
    capturePushNotificationSubscriptions: false,
    errorTracking: {
      autocapture: { uncaughtExceptions: false, unhandledRejections: true, nativeCrashes: false },
    },
    customAppProperties: {},
    customStorage: {
      getItem: key => NativeAppSettings.getPreference(`ph_${key}`),
      setItem: (key, value) => {
        if (live) NativeAppSettings.setPreference(`ph_${key}`, value);
      },
    },
    before_send: event => {
      if (!live || !event) return null;
      try {
        return sanitizeEvent(event as OutgoingEvent, app, knownDevices()) as typeof event;
      } catch {
        return null;
      }
    },
  });

  // Only event uploads may leave, and nothing at all after an opt-out. The SDK
  // fetches remote config even when told not to.
  const transport = client as unknown as { fetch: (url: string, options: object) => Promise<unknown> };
  const send = transport.fetch.bind(client);
  transport.fetch = (url, options) =>
    live && url.endsWith('/batch/') ? send(url, options) : Promise.resolve({ status: 200, text: async () => '', json: async () => ({}) });

  // Our own handler: the SDK's one initializes the native SDK for fatal errors.
  const errorUtils = (globalThis as { ErrorUtils?: typeof ErrorUtils }).ErrorUtils;
  const previous = errorUtils?.getGlobalHandler();
  const handler = (error: unknown, isFatal?: boolean) => {
    if (!live) return previous?.(error, isFatal);
    client.captureException(error, { $exception_level: isFatal ? 'fatal' : 'error' });
    if (!isFatal) return previous?.(error, isFatal);
    // Store the report before React Native ends the process, then try to send it.
    const storage = (client as unknown as { _eventsStorage?: { waitForPersist: () => Promise<void> } })._eventsStorage;
    const sent = Promise.resolve(storage?.waitForPersist()).then(() => client.flush()).catch(() => {});
    const timeout = new Promise<void>(resolve => setTimeout(resolve, 1500));
    void Promise.race([sent, timeout]).then(() => previous?.(error, isFatal));
  };
  errorUtils?.setGlobalHandler(handler);

  NativeAppSettings.setCrashCapture(true);
  void sendNativeCrash(client);

  return {
    client,
    stop: () => {
      live = false;
      if (previous && errorUtils?.getGlobalHandler() === handler) errorUtils.setGlobalHandler(previous);
    },
  };
}

/** Sends the crash that the native handler stored before the app last closed. */
async function sendNativeCrash(client: PostHog): Promise<void> {
  try {
    const stored = await NativeAppSettings.takePendingCrash();
    if (!stored) return;
    const exceptions = JSON.parse(stored) as { type: string; value: string; frames: object[] }[];
    client.capture('$exception', {
      $exception_level: 'fatal',
      $exception_list: exceptions.map(({ type, value, frames }) => ({
        type,
        value,
        mechanism: { type: 'onuncaughtexception', handled: false },
        stacktrace: { type: 'raw', frames: frames.map(frame => ({ ...frame, platform: 'java' })) },
      })),
    });
  } catch {
    // A damaged record is not worth a second failure.
  }
}

/**
 * Reads the stored choice and, only if the person opted in, starts reporting.
 * Development builds report only from the explicit Settings test action.
 */
export async function initAnalytics(allowDevelopment = false): Promise<void> {
  await loadConsent();
  if (consent !== 'granted' || session || (__DEV__ && !allowDevelopment)) return;
  starting ??= (async () => {
    const info = (await NativeAppSettings.getAppInfo()) as Omit<AppFacts, 'androidVersion'>;
    await purging;
    if (consent !== 'granted' || session) return;
    const release = (Platform.constants as { Release?: string } | undefined)?.Release ?? '';
    session = createSession({ ...info, androidVersion: release.split('.')[0] });
  })()
    .catch(error => { console.warn('Crash reporting could not start', error); })
    .finally(() => { starting = undefined; });
  await starting;
}

export function isAnalyticsEnabled(): boolean {
  return consent === 'granted';
}

export function setAnalyticsEnabled(next: boolean): void {
  answered = true;
  consent = next ? 'granted' : 'denied';
  NativeAppSettings.setPreference(CONSENT_KEY, consent);
  NativeAppSettings.setPreference(LEGACY_OPT_OUT_KEY, next ? '0' : '1');
  if (next) {
    void initAnalytics();
    return;
  }
  session?.stop();
  session = undefined;
  commandErrors.clear();
  void purge();
}

export function track(event: string, properties?: Record<string, string | number | boolean>): void {
  void initAnalytics().then(() => { session?.client.capture(event, properties); });
}

export function captureError(error: unknown, context?: Record<string, string>): void {
  void initAnalytics().then(() => { session?.client.captureException(error, context); });
}

/** Native messages may contain device addresses or pairing data; send only a safe error category. */
export function captureCommandError(operation: string, error: unknown): void {
  const code = (error as { code?: unknown } | null)?.code;
  const category = typeof code === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(code) ? code : 'CommandError';
  const key = `${operation}:${category}`;
  const last = commandErrors.get(key);
  if (last !== undefined && Date.now() - last < COMMAND_ERROR_INTERVAL_MS) return;
  commandErrors.set(key, Date.now());
  captureError(new Error(`Remote command failed: ${category}`), { operation });
}

/** A nonfatal report, flushed immediately so setup can be checked on a real phone. */
export async function sendTestError(): Promise<void> {
  await initAnalytics(true);
  if (consent !== 'granted') throw new Error('Turn on Share analytics and crash reports first.');
  if (!session) throw new Error('Crash reporting is unavailable.');
  session.client.captureException(new Error('TV Remote error tracking test'), { source: 'settings_test' });
  await session.client.flush();
}
