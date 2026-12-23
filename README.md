# TV Remote for Android

Control Apple TV, Roku, Fire TV, Google TV and Android TV from Android. The React
Native interface uses a Kotlin Companion Link / MRP implementation for Apple TV,
ECP for Roku and the Android TV Remote v2 protocol for Google TV and Android TV,
with a bound service for the remote connection and playback details.

## Architecture

```
React Native UI (src/)
  -> TurboModule command/event facade (AppleTVModule.kt, FoldStateModule.kt, HapticsModule.kt)
    -> AppleTVService (bound service, owns the controller)
      -> AppleTVController (session/controller layer, only class besides
         discovery/securestore that touches the protocol module directly)
        -> android/protocol (vendored, near-verbatim -- see android/protocol/UPSTREAM.md)
```

`FoldStateModule` is independent of `AppleTVService`. `Media3PlaybackAdapter`
is a projection of `AppleTVController`'s MRP now-playing state onto a Media3
`Player`, not a second state machine -- commands issued through the Media3
session forward back into the controller. The service stays alive while clients
are bound, or as a connected-device foreground service during playback, and rebuilds its session from persisted state
(`CredentialStore` / `AppleTvSecureStore`, AndroidKeyStore-backed AES-GCM, no
EncryptedSharedPreferences) on every `onCreate()`, including after process
death.

## Pinned toolchain (resolved during setup)

| | Version |
|---|---|
| JDK | Temurin 21 (via `mise`) |
| Android compileSdk / targetSdk | 36 (Android 16) |
| Android minSdk | 26 |
| build-tools | 36.1.0 |
| NDK | 27.1.12297006 |
| Kotlin | 2.2.0 |
| React Native | 0.87.1 (New Architecture on) |
| React | 19.2.3 |
| react-native-reanimated | 4.6.0 |
| react-native-worklets | 0.12.2 |
| react-native-gesture-handler | 3.3.0 |
| react-native-safe-area-context | 5.5.2 |
| react-native-svg | 15.15.5 |
| androidx.window | 1.5.1 |
| androidx.media3 (session/common) | 1.5.1 |
| androidx.core-ktx | 1.16.0 (pinned below 1.19.x, which requires compileSdk 37) |
| kotlinx-coroutines-android | 1.11.0 |

The SDK/JDK toolchain is installed locally under `.toolchain/` (gitignored,
not system-wide) and pinned via `.mise.toml`. Before running any Gradle/adb
command in a fresh shell:

```sh
eval "$(mise env -s bash)"
```

## Running it

```sh
npm install
eval "$(mise env -s bash)"
npx react-native run-android   # or: cd android && ./gradlew :app:installDebug
```

Builds and emulator launch have been verified. Pairing, audio control, playback
metadata, and background behavior still need testing with real TVs and phones.
Use the hardware checklist below.

## Layout

`src/adaptive/geometry.ts` turns the window, system bars and hinge into one of
four layouts, and `src/shell/Shell.tsx` places the remote and the other screens
in it. The remote stays mounted when the phone folds or unfolds.

| Layout | When | Where things go |
|---|---|---|
| `single` | Phone, folded | Other screens open over the remote |
| `book` | Unfolded, tablets | Remote on one half, other screens on the other |
| `table` | Half open with a level hinge | Remote on the lower half |
| `short` | Phone on its side | Buttons beside the touchpad |

**Settings > Remote** chooses which side the remote is on. Colours live in
`src/theme/schemes.ts`.

## Diagnostics

**Settings > Playback diagnostics** shows the connection and playback state, what
the TV reports, touch throughput, frame rate, and the current layout and hinge.

## Manual hardware test checklist

- [ ] First-run discovery finds real Apple TVs on the network
- [ ] Companion Link pairing (PIN entry) succeeds and connects
- [ ] AirPlay pairing for now-playing metadata (if prompted) succeeds
- [ ] Touchpad feels like the physical Siri Remote's touch surface (not 4-way swipe)
- [ ] Holding an arrow scrolls until the finger lifts, and stops there
- [ ] The apps drawer opens with a swipe up from anywhere along the bottom of the touchpad, and closes with a flick down from anywhere on it
- [ ] Holding rewind or fast forward opens the spin ring, and each turn skips the time it shows
- [ ] Fold/unfold while connected preserves the connection and app state
- [ ] Split-screen and rapid resize don't clip controls or place them under the hinge
- [ ] Repeated device-picker open/close stays smooth, no dropped frames
- [ ] Edge/corner touchpad gestures behave correctly
- [ ] Apple TV sleep/wake via the Power button
- [ ] Reconnect after Wi-Fi loss/change
- [ ] Pairing cancel and pairing failure (wrong PIN) recover cleanly
- [ ] Background the app during playback, then foreground -- state is intact
- [ ] Opening and connecting the remote posts no activity until content is playing
- [ ] Playing content shows a Live Update chip and expanded card on supported Android 16+ phones
- [ ] Pausing, stopping, losing playback metadata, or disconnecting removes the activity
- [ ] Pause and supported skip actions control the TV without opening the app
- [ ] After process death, reopening the app reconnects cleanly

## Playback controls and Roku TVs

- The remote stays bound while idle. While content is playing, a connected-device
  foreground service keeps playback monitoring and controls available in the background.
  It returns to a bound service on pause, stop, missing metadata, or disconnect.
- For Apple TV content details, open **Settings > Enable playback details**
  and enter the separate AirPlay code. Companion pairing alone only
  enables remote commands. The metadata connection retries after a dropped
  channel or failed heartbeat.
- Add the **TV playback controls** widget from your launcher's widget picker to
  see available content details. Its play/pause button opens the remote and
  sends the command once the service binds.
- A short touchpad swipe sends one arrow. Swiping farther sends another for every `SWIPE_STEP` (110 dp)
  after it, so a swipe across the whole pad is about three. Change that one number in
  `src/remote/SwipePad.tsx` to tune it.
- Holding an arrow keeps it down until you let go, and the TV scrolls (`startHold`/`endHold`). Apple TV,
  Fire TV and Roku repeat a button that is down by themselves. Google TV gets repeated presses, and so
  does volume on every TV. Leaving the app, disconnecting or pressing another button lets go. If a Fire TV
  or Roku can't be reached at that moment, its release is sent again for about a minute.
- Holding still on the touchpad, or holding OK, sends a long select: the button goes down on the TV
  while your finger is still on the phone, and comes up a second later (`holdButton`). The TV gets a
  separate press and release: HID down/up on Apple TV, `START_LONG`/`END_LONG` on Google TV,
  `keyDown`/`keyUp` on Fire TV and `keydown`/`keyup` on Roku. `src/remote/holds.ts` lists the other
  buttons that can be held on each kind of TV. The rest are ordinary presses however long they are held.
- Discovery includes Roku SSDP alongside Apple's Companion discovery. Roku TVs
  connect through local ECP on port 8060 without an Apple pairing code. Enable
  **Settings > System > Advanced system settings > Control by mobile apps** on
  the Roku. ECP uses local HTTP, so the Android app permits cleartext traffic.
  Roku navigation, play/pause, rewind, fast forward, volume keys, mute and TV power are supported.
  Swipe-pad and notification controls use Roku Rev/Fwd keys, not a promised ten-second skip.
  Roku content metadata varies by channel; exact seeking and skip-by-seconds
  are not advertised. This does not add generic HomeKit or all AirPlay TV support.
- The phone's volume keys control the connected device: Apple TV, Roku, HomePod and
  other AirPlay speakers, Cast devices, Google TV, and any Fire TV that reports volume support. HomePods ignore
  volume key presses over AirPlay, so the app sets the next level instead.
- On Android, Fire TV discovery also scans the phone's local IPv4 /24 when
  multicast discovery is unavailable. On a wider subnet, devices outside that
  /24 require multicast discovery to be visible.
- Fire TV lists its own apps, so the app drawer shows what is installed. It has no
  network command for changing HDMI inputs.
- Google TV and Android TV pair with the six-character code on the TV. The protocol
  can't list apps or inputs. The drawer offers a fixed set of apps, and one that the
  TV refuses to open can be hidden. After pairing, a short check asks whether the TV
  really changes HDMI port; HDMI ports appear only for a TV that passes. Typing isn't
  supported.
- Apple TV volume uses relative up/down keys. Held rocker repeats do not queue
  behind a slow TV, and stale input expires. Every key press attempts a release
  even when cancelled or when an acknowledgement fails. Infrared-only audio setups
  still need a physical remote or another supported control path.

Roku protocol reference: https://developer.roku.com/dev/docs/external-control-api

Verification for this update includes TypeScript, Jest swipe regression and
render checks, native Roku parsing/identity tests, protocol tests and a release
APK build. Real Apple TV/Roku connections, background behavior,
and physical volume/gesture feel still need hardware testing.

## GitHub releases and app updates

[Download the latest APK](https://github.com/MONKE2525E/AppleTVRemoteAndroid/releases/latest).
Install this version once to receive future update prompts. Open **App updates**
on the discovery screen or in the connected remote's device selector to check
manually. The app checks for updates daily in the background and shows a notification when
a new version is available. Turn off **Update notifications** in Settings to
stop background checks and alerts. Background notifications require notification
permission. Android may delay background checks to save battery.

Updates download only when you tap **Install update**. Allow TV Remote to install
apps when Android prompts, return to the app, and tap the button again. The app
checks the APK's size, SHA-256 hash, package identity, version code, and signing
certificate before opening Android's confirmation screen. No GitHub login is
needed. Playback connections and saved pairings remain during normal updates.

To publish a new version, increase both values in `version.properties`, push the
change, and run **Publish release** from the repository's Actions tab. The workflow
runs checks, builds a signed universal APK, and publishes `TVRemote.apk`,
`update.json`, `update-v2.json`, and `SHA256SUMS`. Fill in the **notes** input to
write the release notes yourself. Keep version codes increasing. Existing release
versions cannot be overwritten by the workflow.

The repository uses GitHub Actions secrets `ANDROID_KEYSTORE_BASE64`,
`ANDROID_STORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`.
Signing keys, local SDK files, saved device credentials, and build outputs are
excluded from source control.

### Signing key rotation

Releases up to now use the original app's public debug signing identity. The app
is moving to a private key with an APK Signature Scheme v3 lineage, so installed
copies update in place without reinstalling.

- **1.5.0 is the bridge.** It is still signed with the old key, and its updater
  also accepts the pinned new certificate when the APK's signing history includes
  the installed one. Publish it before any rotated release.
- Version 1.4.0 and earlier read `update.json` and cannot accept a rotated APK.
  For every version after 1.5.0, the workflow copies `update.json` from the
  v1.5.0 release, so those installs update to the bridge first. Do not delete
  that release or its files.
- On Android 9, the in-app updater in 1.4.0 and earlier rejects every APK.
  Those installs need the 1.5.0 APK downloaded and opened once; this keeps app
  data.
- 1.5.0 and later read `update-v2.json`, which describes the newest release.
- After installing a rotated release, the app refuses APKs signed only with the
  old key.
- Android 8.0 and 8.1 do not support rotation. They keep seeing the old key, so
  that public key can still sign an update they will accept.

The publish workflow does not sign with the new key yet. `scripts/sign-rotated.sh`
signs a built APK locally; its header lists the inputs. Keep the new keystore,
its password, and the lineage file backed up outside the repository.

The vendored protocol code and notices are in `android/protocol/`.

## Error tracking

Analytics and crash reports are one opt-in, off by default. Onboarding asks new
installs, and an updated install is asked once. Someone who turned crash reports
off in an older version is not asked. Until a person opts in, the PostHog SDK is
not loaded, no ID exists and nothing is sent. Turning it off in **Settings >
Privacy** stops sending and deletes the ID and any queued events.

Events carry a random ID, app version, Android major version and a short list of
allowed properties. `src/analytics/sanitize.ts` builds each event from an
allowlist, and `scrub.ts` removes addresses, hostnames, serials and device names
from error text and stack data. `settings/CrashCapture.kt` stores a Kotlin or
Java crash and JavaScript sends it, scrubbed, on the next launch. Native (NDK)
crashes and ANRs are not captured. Development builds send only the test report.

For readable JavaScript stacks, set
the GitHub Actions repository variable `POSTHOG_CLI_PROJECT_ID` and secret
`POSTHOG_CLI_API_KEY`. Use a project-restricted key with error tracking write.
The Metro serializer inserts a chunk ID into the bundle and source map. The
release workflow installs PostHog CLI and the Gradle hook uploads Hermes maps. Without credentials, builds still work
and the workflow warns that source maps were skipped. Local release builds use
the same environment variables, plus a globally installed `@posthog/cli`.

See [PostHog's React Native source map setup](https://posthog.com/docs/error-tracking/upload-source-maps/react-native).

## Android playback activity

The service publishes one MediaStyle notification with the real Media3 platform
session token. The earlier ProgressStyle notification is cancelled, including
notifications retained across an APK update. Samsung's Media player Now Bar and
Android's system media controls consume the same session. MediaStyle is not
eligible for Android's separate promoted Live Update chip API.

AppleTVService extends MediaSessionService and registers its session so Media3's
notification controller exports the available custom commands to the platform
session. It overrides notification publication to retain one card and the
connected-device foreground-service type. Back/forward command buttons are
registered with the session, not only the notification. Roku sends Rev/Fwd keys;
Apple TV sends relative ten-second skips when supported. The session exposes the
GET_TIMELINE command so reported duration reaches Android's media metadata.

TV-provided artwork takes precedence. Roku fetches the active channel icon from
query/icon/<plugin-id>, caches it per channel, and retries failures after a minute.
If the player omits its plugin ID, query/active-app supplies the channel identity.
For on-demand playback, runtime supplies duration when duration is missing or zero.
Image responses are bounded to 512 KiB. If artwork is unavailable, the card is
plain in the colour of the app's theme. A Roku channel icon is not the
video thumbnail. Roku YouTube may omit video title, duration, position and video
artwork from query/media-player; this feed cannot supply those missing details.
No timer or video identity is invented.

The card comes when something starts playing and stays for 30 minutes while it is
paused, so it can be resumed from there (`PlaybackCard`). It ends on stop or
disconnect. What was already paused when the phone connected gets no card.
Dismissal suppresses the activity until the next playback session or content
change. Settings > Playback diagnostics shows TV timing and system notification
state for hardware troubleshooting.

Allow Playback activities and updates in the app's Settings. On Samsung enable
lock-screen notifications and Media player under Lock screen and AOD > Now bar.
Apple TV requires the separate AirPlay playback-details pairing before it can
supply playback state. The pairing action is also visible on the remote screen.

References:
- [Android system media controls and custom buttons](https://developer.android.com/media/implement/surfaces/mobile)
- [Connected-device foreground services](https://developer.android.com/develop/background-work/services/fgs/service-types#connected-device)
- [Samsung Now Bar settings](https://www.samsung.com/za/support/mobile-devices/how-to-use-the-now-bar-on-the-lock-screen-of-your-samsung-galaxy-device/)
- [Roku ECP metadata and channel icons](https://developer.roku.com/dev/docs/external-control-api)

PlaybackLiveUpdateAndroidTest checks eligibility, dismissal and bitmap decoding.
Its integration test runs the controller/service against a Roku HTTP fixture,
verifies that only the media notification is posted, checks platform duration and
artwork, sends the platform session's rewind/fast-forward custom actions and
Pause, and checks that the card stays on pause and goes on stop and disconnect. Emulator verification
covers the system media card. The user confirmed the preceding APK appears in
Samsung's Now Bar; physical Apple TV and this revision's Samsung rendering still
require hardware verification.

## Mini remote

Tapping the media card, the Live Update or the phone audio notification opens a small
sheet over whatever is on screen (`MiniRemoteActivity`, `src/mini/`). For a TV it shows
what is playing, and **Remote** switches it to the touchpad or arrows, as set for the
full remote, with Back, Home, play/pause and volume. For phone audio it has the volume, saved groups and every speaker. **+** adds
one to what is playing. Picking a row moves the sound there, and the old speakers stop
before the new ones start. AirPlay and Cast are never mixed.

Pulling the sheet up opens the full app. For a TV, a short pull opens the remote first
and a longer or faster one goes to the app. The phone audio list scrolls, so there the
pull starts at the title.

The card has no button for it, because Android blocks a media session's custom action
from opening a window while the app is in the background. The card's output menu
belongs to the system: `setRemotePlaybackInfo` needs `MEDIA_CONTENT_CONTROL`, which
other apps don't get.

The card also reports the volume. Devices that say how loud they are get a slider, and
the rest can be turned up and down, also with the phone's volume keys.

## Phone audio

**Devices > Phone audio** plays whatever the phone is playing on an AirPlay or Cast
speaker or TV. It needs Android 10. Speakers are up to 2 seconds behind the phone, and
an Apple TV about 5, so it suits music and not video.

- Android asks for the audio recording permission once and for screen sharing every
  time. Both are its rules for playback capture. The app records no microphone, makes no
  picture of the screen and keeps no sound.
- The phone is muted while it plays elsewhere, unless **Also play on this phone** is on.
  Turning the phone up with its buttons outside the app turns that on. In the app the
  buttons change the speakers' volume.
- It keeps going with the screen off and locked. The notification has Quieter, Louder
  and Stop. Stopping also pauses the music, so it doesn't carry on out loud.
- An app can refuse to share its sound. Android then hands over silence without saying
  so. After 4 seconds of silence while something is playing, the app says that this is why.
- An Apple TV asks for its AirPlay code the first time. This is a separate code from the
  one for the remote.
- An Apple TV that plays alone fetches the sound from the phone with its own player. If
  HomePods are its speakers it accepts AirPlay's realtime sound and stays silent, and its
  player is the only way to reach them. That can't be kept in time with other speakers, so
  such a TV can't join a group. The sound goes over the local network unencrypted, at an
  address with a random key that only the TV is given and that ends with the playback.
- HomePods set up as an Apple TV's home theater speakers can't be picked. Their traffic
  goes through the Apple TV and is too slow to play directly. Choose the Apple TV instead.

### Speaker groups

**New group** in the same place saves several speakers under one name. They play the same
sound in time with each other, with one volume for the group and one for each speaker.

- A group uses AirPlay or Google Cast, never both, because the two can't be kept in time
  with each other. A TV that has both can join either way.
- Speakers can be added and removed while the group plays. When one can't be reached, the
  others carry on and it joins again when it is back.
- Groups made in Google Home play on their own, but can't be put inside another group.
- Groups are saved on the phone. Analytics count the speakers and name the system, never
  the group or its speakers.

`android/app/.../speakers/` holds the capture and its foreground service.
`android/protocol/` sends the sound, and `tools/speaker-sync/` measures it with software
receivers. One HomePod mini on OS 27.3 has accepted a stream from this sender. How closely
several HomePods stay together has not been measured.

## Google Cast devices

Nest and Google Home speakers, other Cast speakers, Cast TVs and speaker groups made
in the Google Home app connect directly over the local network, without pairing. The
app shows what is playing and offers volume, mute, play/pause, next and previous when
the device says it supports them. A speaker whose volume is fixed shows no volume
controls. A TV that is also a Google TV appears once, as the Google TV.

This has been tested against a software Cast device, not a physical one.

## AirPlay targets

Discovery includes AirPlay receivers. HomePods and AirPlay
receivers can attempt an AirPlay 2 MRP connection using transient HAP pairing
(PIN 3939 for open network access) or stored credentials from the PIN pairing
flow. The MRP channel provides now-playing metadata and artwork, play/pause,
next/previous and volume controls when the receiver exposes them. Compatibility of generic AirPlay receivers is not
known from DNS-SD alone; an AirPlay 1 receiver or a receiver without the MRP
tunnel cannot use these controls.

`transferPlayback` requests a cluster-aware MRP output-device selection and
waits for the connected receiver to report the target in its output group. It
routes audio; it does not transfer a video session. Routing needs an active
MRP connection and a target advertising an output UID. The PIN flow, receiver
controls, routing, and Samsung artwork rendering require real hardware testing;
none has been verified on a HomePod or other physical receiver.

When MRP does not provide artwork, the app may search the iTunes catalog using
the current title and artist. It accepts only exact title and artist matches
for music, caches successful images locally, and uses the result in playback
notifications and `artworkChanged`. This sends those metadata fields to Apple.
For the YouTube app it searches YouTube instead, which sends the title and channel to
Google, and takes the thumbnail only when both match exactly. YouTube's search is not a
documented API, so this can stop working. The card then falls back to a plain colour. Artwork requests and Samsung notification
rendering still require verification on real hardware.
