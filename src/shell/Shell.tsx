import { useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import type { Rect } from '../adaptive/geometry';
import { useAdaptiveLayout } from '../adaptive/useAdaptiveLayout';
import { track } from '../analytics/analytics';
import { deviceKind, isMediaTarget } from '../appletv/deviceKinds';
import { useAppIconCache } from '../appletv/useAppIconCache';
import { useAppleTV } from '../appletv/useAppleTV';
import { AppsPanel } from '../apps/AppsPanel';
import { AddDevicePanel } from '../devices/AddDevicePanel';
import { DevicesPanel } from '../devices/DevicesPanel';
import { DiagnosticsPanel } from '../diagnostics/DiagnosticsPanel';
import { InputCheck } from '../googletv/InputCheck';
import { MissingApp } from '../googletv/MissingApp';
import { triggerHaptic } from '../haptics/haptics';
import { Remote } from '../remote/Remote';
import { TypeField } from '../remote/TypeField';
import { useTextEntry } from '../remote/useTextEntry';
import { ColourPanel } from '../settings/ColourPanel';
import { SettingsPanel } from '../settings/SettingsPanel';
import { GroupPanel } from '../speakers/GroupPanel';
import { PhoneAudioPanel } from '../speakers/PhoneAudioPanel';
import { useStyles, type Colors } from '../theme/theme';
import { PAGE_IN, PAGE_OUT } from '../ui/motion';
import { PageHeader } from '../ui/Page';
import { Sheet, useSheetMotion } from '../ui/Sheet';
import { TourPanel } from '../tour/TourPanel';
import { closePanel, closePanels, closeTour, openPanel, usePanel, type Panel } from './panels';
import { useKeyboardTop } from './useKeyboardTop';

const place = ({ x, y, width, height }: Rect) => ({ position: 'absolute' as const, left: x, top: y, width, height });

/**
 * Arranges the remote and everything else. On a phone other screens open over
 * the remote; on a foldable they sit beside it. The remote stays mounted
 * through both, so folding never interrupts what someone is doing.
 */
export function Shell() {
  const styles = useStyles(makeStyles);
  const { devices, connection, apps } = useAppleTV();
  const { main, side, row, mirrored } = useAdaptiveLayout();
  const panel = usePanel();
  const keyboardTop = useKeyboardTop();
  const appsMotion = useSheetMotion();
  const devicesMotion = useSheetMotion();
  const [pulling, setPulling] = useState(false);
  // Someone picked a device to add. Connecting to it must not take the panel away, because it may still ask for a code.
  const [picking, setPicking] = useState(false);

  const device = connection.state === 'connected' ? connection.device : null;
  const deviceType = device ? deviceKind(device) : null;
  const hasApps = device !== null && !isMediaTarget(device);
  const nothingSaved = connection.state === 'disconnected' && devices.length === 0;

  useAppIconCache(device, apps);
  useEffect(() => {
    if (deviceType) track('device_connected', { kind: deviceType });
  }, [deviceType]);
  // The apps belong to a device that is gone.
  useEffect(() => {
    if (panel === 'apps' && !hasApps) closePanels();
  }, [panel, hasApps]);
  const rokuSession = connection.state === 'connected' ? connection.rokuSession ?? undefined : undefined;
  const entry = useTextEntry({
    // The app can't type on the others.
    enabled: deviceType === 'apple_tv' || deviceType === 'roku',
    roku: deviceType === 'roku',
    rokuSessionId: rokuSession,
    sessionId: rokuSession ?? device?.id ?? '',
  });

  const adding = panel === 'add' || (panel === null && (picking || nothingSaved));
  const finishAdding = () => {
    setPicking(false);
    closePanels();
  };
  const stopAdding = () => {
    setPicking(false);
    closePanel();
  };
  const { open: typing, close: stopTyping } = entry;
  // The first screen anyone sees has nothing behind it, so Back leaves the app there.
  const canGoBack = typing || panel !== null || (picking && !nothingSaved);
  const goBack = useRef(stopAdding);
  // Without an on-screen keyboard to dismiss, Back is what ends typing.
  goBack.current = typing ? stopTyping : adding ? stopAdding : panel === 'tour' ? closeTour : closePanel;
  useEffect(() => {
    if (!canGoBack) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      goBack.current();
      return true;
    });
    return () => subscription.remove();
  }, [canGoBack]);

  const addPanel = (
    <AddDevicePanel
      onPick={() => setPicking(true)}
      onDone={finishAdding}
      onBack={panel === 'add' ? stopAdding : nothingSaved ? undefined : finishAdding}
      onSettings={nothingSaved && panel === null ? () => openPanel('settings') : undefined}
    />
  );
  const render = (which: Panel | 'type') => {
    switch (which) {
      case 'settings': return <SettingsPanel onBack={closePanel} />;
      case 'colour': return <ColourPanel onBack={closePanel} />;
      case 'tour': return <TourPanel onBack={closeTour} />;
      case 'diagnostics': return <DiagnosticsPanel onBack={closePanel} />;
      case 'add': return addPanel;
      case 'phoneAudio': return <PhoneAudioPanel onBack={closePanel} />;
      case 'group': return <GroupPanel onBack={closePanel} />;
      default: return null;
    }
  };

  // What stands beside the remote when nothing was opened.
  const beside: Panel = adding ? 'add' : panel ?? (hasApps ? 'apps' : 'devices');
  const page: Panel | null = adding ? 'add' : panel === 'apps' || panel === 'devices' ? null : panel;
  // Ends an area where the keyboard starts. One that is entirely under the keyboard, like the lower half of a
  // half-open foldable, has nothing to type into and stays as it is.
  const above = (area: Rect) => {
    const room = keyboardTop === null ? area.height : keyboardTop - area.y;
    return place({ ...area, height: room < 120 ? area.height : Math.min(area.height, room) });
  };
  const screen: Panel | 'type' | null = side ? (entry.open ? 'type' : beside) : page;
  // The tour has a touchpad of its own, and a screen reader must not mistake the one that works the TV for it.
  const covered = (!side && (page !== null || panel !== null)) || screen === 'tour';

  return (
    <View style={styles.root}>
      <View
        style={entry.open ? above(main) : place(main)}
        importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={covered}
      >
        <Remote
          connection={connection}
          area={main}
          row={row}
          mirrored={mirrored}
          entry={entry}
          showField={!side}
          pullable={!side}
          apps={{
            motion: appsMotion,
            onPull: () => setPulling(true),
            onSettle: open => {
              setPulling(false);
              if (open) {
                triggerHaptic('selection');
                openPanel('apps');
              }
            },
          }}
        />
      </View>

      {side ? null : (
        <>
          {hasApps && device ? (
            <Sheet tall title="Apps" motion={appsMotion} open={panel === 'apps'} active={panel === 'apps' || pulling} onClose={closePanels}>
              <AppsPanel device={device} active={panel === 'apps' || pulling} onLaunch={closePanels} />
            </Sheet>
          ) : null}
          <Sheet title="Devices" motion={devicesMotion} open={panel === 'devices' && !adding} onClose={closePanels}>
            <DevicesPanel inSheet />
          </Sheet>
        </>
      )}

      {/* One place in the tree for both layouts, so folding keeps an open screen, and the code being typed into it. */}
      {screen ? (
        <Animated.View key={screen} entering={PAGE_IN} exiting={side ? undefined : PAGE_OUT} style={side ? [above(side), styles.clip] : styles.page}>
          <View style={side ? styles.root : [above(main), styles.clip]}>
            <View style={side ? styles.root : styles.column}>
              {screen === 'type' ? (
                <>
                  <PageHeader title={`Type on ${device?.name ?? 'your TV'}`} onBack={entry.close} />
                  <View style={styles.field}><TypeField entry={entry} /></View>
                </>
              ) : screen === 'apps' && device ? (
                <>
                  <PageHeader title="Apps" />
                  <AppsPanel device={device} active />
                </>
              ) : screen === 'devices' ? (
                <DevicesPanel onBack={panel === 'devices' && hasApps ? closePanel : undefined} />
              ) : render(screen)}
            </View>
          </View>
        </Animated.View>
      ) : null}

      {device && deviceType === 'android_tv' ? (
        <>
          <InputCheck key={device.id} device={device} />
          <MissingApp device={device} />
        </>
      ) : null}
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.page },
  clip: { overflow: 'hidden' },
  page: { ...StyleSheet.absoluteFill, backgroundColor: c.page },
  column: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center' },
  field: { paddingHorizontal: 16 },
});
