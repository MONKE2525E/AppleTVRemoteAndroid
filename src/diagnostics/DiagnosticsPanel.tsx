import { useEffect, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import type { Rect } from '../adaptive/geometry';
import { useAdaptiveLayout } from '../adaptive/useAdaptiveLayout';
import { useFoldState } from '../adaptive/useFoldState';
import { appleTV } from '../appletv/client';
import type { DiagnosticsSnapshot } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { Row, Section, Value } from '../ui/List';
import { Page } from '../ui/Page';
import { useJsFps } from './useJsFps';

const POLL_MS = 1000;

const rect = (r: Rect) => `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;

/** Connection, playback, touch and layout state for troubleshooting. Polls only while open. */
export function DiagnosticsPanel({ onBack }: { onBack: () => void }) {
  const { connection, playback, capabilities } = useAppleTV();
  const layout = useAdaptiveLayout();
  const fold = useFoldState();
  const { width, height } = useWindowDimensions();
  const jsFps = useJsFps(true);
  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null);
  const [touchPerSec, setTouchPerSec] = useState(0);
  const [coalescedPerSec, setCoalescedPerSec] = useState(0);
  const previous = useRef<DiagnosticsSnapshot | null>(null);

  useEffect(() => {
    let cancelled = false;

    const poll = async () => {
      try {
        const next = await appleTV.getDiagnosticsSnapshot();
        if (cancelled) return;
        const prev = previous.current;
        if (prev) {
          setTouchPerSec(Math.max(0, next.touchEventsSent - prev.touchEventsSent));
          setCoalescedPerSec(Math.max(0, next.touchEventsCoalesced - prev.touchEventsCoalesced));
        }
        previous.current = next;
        setSnapshot(next);
      } catch {
        // best-effort; diagnostics must never crash the app
      }
    };

    void poll();
    const id = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  const value = (title: string, text: string) => <Row key={title} title={title} trailing={<Value>{text}</Value>} />;
  const flags = capabilities ? Object.entries(capabilities).filter(([, on]) => on).map(([name]) => name).join(', ') || 'none' : '—';
  const bounds = fold.bounds;

  return (
    <Page title="Diagnostics" onBack={onBack}>
      <Section title="Connection">
        {value('State', connection.state)}
        {value('Device', snapshot?.currentDeviceName ?? '—')}
        {value('Discovered', String(snapshot?.discoveredDeviceCount ?? 0))}
        {value('Reconnects', String(snapshot?.reconnectCount ?? 0))}
        {value('MRP connected', String(snapshot?.mrpConnected ?? false))}
      </Section>

      <Section title="Playback">
        {value('State', playback?.playbackState ?? '—')}
        <Row title="Title" detail={playback?.title ?? '—'} />
        {value('Media3 active', String(snapshot?.media3Active ?? false))}
        {value('Media3 playWhenReady', String(snapshot?.media3PlayWhenReady ?? false))}
        <Row title="Capabilities" detail={flags} />
      </Section>

      <Section title="Playback activity">
        {value('System media notification', String(snapshot?.systemMediaNotification ?? false))}
        {value('Foreground playback', String(snapshot?.playbackForeground ?? false))}
        {value('Foreground deferred', String(snapshot?.playbackForegroundDeferred ?? false))}
        {value('Notifications enabled', String(snapshot?.notificationsEnabled ?? false))}
        {value('Live Updates supported', String(snapshot?.liveUpdatesSupported ?? false))}
        {value('Live Updates allowed', String(snapshot?.liveUpdatesAllowed ?? false))}
        {value('Activity promoted', String(snapshot?.liveUpdatePromoted ?? false))}
        <Row title="Activity error" detail={snapshot?.liveUpdateError ?? 'none'} />
        {value('Timing from TV', playback?.duration != null && playback.elapsedTime != null ? 'Available' : 'Unavailable')}
      </Section>

      <Section title="Touch">
        {value('Received (total)', String(snapshot?.touchEventsReceived ?? 0))}
        {value('Sent (total)', String(snapshot?.touchEventsSent ?? 0))}
        {value('Coalesced (total)', String(snapshot?.touchEventsCoalesced ?? 0))}
        {value('Sent / sec (approx)', String(touchPerSec))}
        {value('Coalesced / sec (approx)', String(coalescedPerSec))}
      </Section>

      <Section title="Performance">
        {value('JS FPS', String(jsFps))}
        {value('UI FPS', 'n/a')}
      </Section>

      <Section title="Layout and fold">
        {value('Window', `${Math.round(width)} x ${Math.round(height)}`)}
        {value('Layout', layout.kind)}
        {value('Main area', rect(layout.main))}
        {value('Side area', layout.side ? rect(layout.side) : 'none')}
        {value('Fold posture', fold.posture)}
        {value('Fold orientation', fold.orientation)}
        {value('Hinge bounds (px)', bounds ? `${bounds.left},${bounds.top} - ${bounds.right},${bounds.bottom}` : 'none')}
        {value('Occlusion', fold.occlusionType)}
      </Section>
    </Page>
  );
}
