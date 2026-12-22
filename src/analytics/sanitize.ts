import { scrubString, type KnownDevice } from './scrub';

/** Everything an event may carry. Anything not named here is dropped. */
const OWN_PROPERTIES = ['kind', 'mode', 'enabled', 'permission', 'result', 'operation', 'source', 'system', 'speakers'];
const EXCEPTION_PROPERTIES = ['$exception_list', '$exception_level', '$debug_images'];
const EXCEPTION_KEYS = ['type', 'value', 'mechanism', 'module', 'thread_id', 'stacktrace'];
const MECHANISM_KEYS = ['type', 'handled', 'synthetic', 'source', 'exception_id', 'parent_id'];
const FRAME_KEYS = ['platform', 'filename', 'abs_path', 'function', 'module', 'lineno', 'colno', 'in_app', 'chunk_id'];
const IMAGE_KEYS = ['type', 'debug_id', 'code_file'];
/** Fields that hold source-code names rather than free text. */
const CODE_KEYS = ['type', 'module', 'function', 'filename', 'abs_path', 'code_file', 'platform'];
const FILE_KEYS = ['filename', 'abs_path', 'code_file'];
/** Build identifiers that symbolication needs verbatim. */
const VERBATIM_KEYS = ['chunk_id', 'debug_id'];

type Bag = Record<string, unknown>;

export interface AppFacts {
  version: string;
  build: string;
  namespace: string;
  androidVersion: string;
}

export interface OutgoingEvent {
  uuid?: string;
  event: string;
  properties?: Bag;
  timestamp?: Date;
}

function scrubValue(value: unknown, key: string, devices: readonly KnownDevice[], depth = 0): unknown {
  if (typeof value === 'string') {
    if (VERBATIM_KEYS.includes(key)) return value;
    // Keep only the bundle or source file name; paths and dev-server URLs carry addresses.
    const text = FILE_KEYS.includes(key) ? value.split(/[?#]/)[0].split('/').pop() ?? '' : value;
    return scrubString(text, devices, CODE_KEYS.includes(key));
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (depth > 6) return undefined;
  if (Array.isArray(value)) return value.map(item => scrubValue(item, key, devices, depth + 1));
  if (typeof value === 'object' && value) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, scrubValue(item, name, devices, depth + 1)]),
    );
  }
  return undefined;
}

function pick(value: unknown, keys: string[], devices: readonly KnownDevice[]): Bag {
  const source = (value ?? {}) as Bag;
  return Object.fromEntries(
    keys.filter(key => source[key] !== undefined).map(key => [key, scrubValue(source[key], key, devices)]),
  );
}

function exception(value: unknown, devices: readonly KnownDevice[]): Bag {
  const source = value as Bag;
  const result = pick(source, EXCEPTION_KEYS, devices);
  if (source.mechanism) result.mechanism = pick(source.mechanism, MECHANISM_KEYS, devices);
  const stack = source.stacktrace as Bag | undefined;
  if (stack) {
    result.stacktrace = {
      type: 'raw',
      frames: (Array.isArray(stack.frames) ? stack.frames : []).map(frame => pick(frame, FRAME_KEYS, devices)),
    };
  }
  return result;
}

/** Builds a new event from the allowlist. Throws rather than pass anything through unchecked. */
export function sanitizeEvent(event: OutgoingEvent, app: AppFacts, devices: readonly KnownDevice[]): OutgoingEvent {
  const source = event.properties ?? {};
  const properties = pick(source, OWN_PROPERTIES, devices);
  for (const key of EXCEPTION_PROPERTIES) {
    if (source[key] === undefined) continue;
    if (key === '$exception_list') {
      properties[key] = (source[key] as unknown[]).map(item => exception(item, devices));
    } else if (key === '$debug_images') {
      properties[key] = (source[key] as unknown[]).map(item => pick(item, IMAGE_KEYS, devices));
    } else properties[key] = scrubValue(source[key], key, devices);
  }
  return {
    uuid: event.uuid,
    event: scrubString(event.event, devices, true),
    timestamp: event.timestamp,
    properties: {
      ...properties,
      $app_version: app.version,
      $app_build: app.build,
      $app_namespace: app.namespace,
      $os_name: 'Android',
      $os_version: app.androidVersion,
      $process_person_profile: false,
      $geoip_disable: true,
      // PostHog only fills in the sender's address when the event has no $ip.
      $ip: '0.0.0.0',
    },
  };
}
