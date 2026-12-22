import type { PlaybackInfo } from '../appletv/types';

/** Devices report a position only when it changes, so add the time since the last report while playing. */
export function positionAt(playback: PlaybackInfo, now: number): number | null {
  const { elapsedTime, duration, playbackState, receivedAt } = playback;
  if (elapsedTime == null) return null;
  const position = elapsedTime + (playbackState === 'playing' && receivedAt ? Math.max(0, now - receivedAt) / 1000 : 0);
  return Math.min(position, duration ?? Infinity);
}

export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}
