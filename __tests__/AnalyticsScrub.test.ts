import { sanitizeEvent } from '../src/analytics/sanitize';
import { scrubString } from '../src/analytics/scrub';

const app = { version: '1.2.0', build: '3', namespace: 'com.privateremote.appletv', androidVersion: '15' };
const devices = [{ name: 'Example Den', address: '198.51.100.7', id: 'device-id-77', identifier: 'ABCD' }];

test.each([
  'Failed to connect to /192.0.2.10:49153',
  'failed to connect to /192.0.2.10 (port 8060) from /192.0.2.20 (port 41234) after 3000ms',
  'connect ECONNREFUSED fe80::1c2d:3e4f:5a6b:7c8d%wlan0',
  'failed to connect to /fe80::a1b2%wlan0 (port 7000)',
  'no route to [2001:db8::1]:49153',
  'peer 2001:db8:0:0:0:ff00:42:8329 closed',
  'mapped ::ffff:192.0.2.10 refused',
  'Unable to resolve host "example-roku": No address associated with hostname',
  'lookup Example-TV.local failed',
  'lookup speaker.lan:8060 failed',
  'GET http://192.0.2.10:8060/query/device-info timed out',
  'cannot reach tv.example.com:443',
  'connect to example-box:8060 failed',
  'arp 00:1A:2b:3C:4d:5E missing',
  'uuid:roku:ecp:P0A070000007 did not answer',
  'serial YN00AB123456 rejected',
  'session 123e4567-e89b-12d3-a456-426614174000 expired',
  "Couldn't pair with 'Kids Room TV' again",
  'Example Den at 198.51.100.7 is asleep',
])('removes identifiers from %s', message => {
  const scrubbed = scrubString(message, devices);
  expect(scrubbed).not.toMatch(/192\.0\.2|198\.51|fe80|2001:db8|ffff:|example|Kids Room|1A:2b|P0A07|YN00|123e4567|49153|8060|41234|speaker\.lan/i);
});

test.each([
  "Cannot read property 'volume' of undefined",
  "undefined is not a function (evaluating 'client.send')",
  'java.net.SocketTimeoutException: timeout after 3000ms',
  'at index.android.bundle:1:23456',
  'at 12:34:56',
  "The device didn't respond",
])('leaves ordinary text alone: %s', message => {
  expect(scrubString(message)).toBe(message);
});

test('only allowlisted data survives, scrubbed at every depth', () => {
  const result = sanitizeEvent({
    event: '$exception',
    properties: {
      $device_name: 'Example Phone', $device_model: 'X', $device_manufacturer: 'Y', $locale: 'en-CA',
      $timezone: 'Zone', $screen_width: 1, $session_id: 's', $set: { name: 'x' }, unknownProp: '192.0.2.10',
      operation: 'connect 192.0.2.10',
      $exception_level: 'error',
      $exception_list: [
        {
          type: 'java.net.ConnectException',
          value: 'Failed to connect to /192.0.2.10:49153',
          extra: 'Example Den',
          mechanism: { type: 'generic', handled: true, data: '192.0.2.10' },
          stacktrace: {
            type: 'raw',
            frames: [{
              platform: 'hermes', function: 'RemoteClient.connect', lineno: 12, colno: 3,
              filename: 'http://192.0.2.10:8081/index.bundle?platform=android', chunk_id: 'chunk-1',
              context_line: 'secret', vars: { host: '192.0.2.10' },
            }],
          },
        },
        { type: 'Error', value: 'cause: Example Den unreachable' },
      ],
    },
  }, app, devices);
  expect(result.properties).toEqual({
    operation: 'connect <ip>',
    $exception_level: 'error',
    $exception_list: [
      {
        type: 'java.net.ConnectException',
        value: 'Failed to connect to /<ip>',
        mechanism: { type: 'generic', handled: true },
        stacktrace: {
          type: 'raw',
          frames: [{
            platform: 'hermes', function: 'RemoteClient.connect', lineno: 12, colno: 3,
            filename: 'index.bundle', chunk_id: 'chunk-1',
          }],
        },
      },
      { type: 'Error', value: 'cause: <device> unreachable' },
    ],
    $app_version: '1.2.0', $app_build: '3', $app_namespace: 'com.privateremote.appletv',
    $os_name: 'Android', $os_version: '15',
    $process_person_profile: false, $geoip_disable: true, $ip: '0.0.0.0',
  });
});

test('throws instead of passing through data it cannot walk', () => {
  expect(() => sanitizeEvent({ event: '$exception', properties: { $exception_list: 'raw 192.0.2.10' } }, app, [])).toThrow();
});
