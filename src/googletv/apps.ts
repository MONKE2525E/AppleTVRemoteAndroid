import type { AppInfo } from '../appletv/types';

/**
 * Apps offered for every Google TV, because it can't say which it has. `bundleId` is the link that opens the app:
 * opening one by its package name stopped working when the Play Store changed. `artId` is the same app in Apple's
 * store, where the pictures come from. An app's own scheme beats a web link: some TVs send web links to a browser
 * stand-in and report success, so the app never learns that nothing opened.
 */
export const GOOGLE_TV_APPS: AppInfo[] = [
  { name: 'YouTube', bundleId: 'vnd.youtube://', artId: 'com.google.ios.youtube' },
  { name: 'Netflix', bundleId: 'netflix://', artId: 'com.netflix.Netflix' },
  { name: 'Prime Video', bundleId: 'https://app.primevideo.com', artId: 'com.amazon.aiv.AIVApp' },
  { name: 'Disney+', bundleId: 'https://www.disneyplus.com', artId: 'com.disney.disneyplus' },
  { name: 'HBO Max', bundleId: 'https://play.hbomax.com', artId: 'com.wbd.stream' },
  { name: 'Apple TV', bundleId: 'https://tv.apple.com', artId: 'com.apple.TVWatchList' },
  { name: 'Spotify', bundleId: 'spotify://', artId: 'com.spotify.client' },
  { name: 'Plex', bundleId: 'plex://', artId: 'com.plexapp.plex' },
  { name: 'Twitch', bundleId: 'twitch://home', artId: 'tv.twitch' },
];
