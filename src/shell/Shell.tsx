import { useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import type { Rect } from '../adaptive/geometry';
import { useAdaptiveLayout } from '../adaptive/useAdaptiveLayout';
import { track } from '../analytics/analytics';
import { deviceKind, isAirPlayTarget } from '../appletv/deviceKinds';
import { useAppIconCache } from '../appletv/useAppIconCache';
import { useAppleTV } from '../appletv/useAppleTV';
import { AppsPanel } from '../apps/AppsPanel';
import { AddDevicePanel } from '../devices/AddDevicePanel';
import { DevicesPanel } from '../devices/DevicesPanel';
import { DiagnosticsPanel } from '../diagnostics/DiagnosticsPanel';
import { triggerHaptic } from '../haptics/haptics';
import { Remote } from '../remote/Remote';
import { TypeField } from '../remote/TypeField';
import { useTextEntry } from '../remote/useTextEntry';
import { ColourPanel } from '../settings/ColourPanel';
import { SettingsPanel } from '../settings/SettingsPanel';
import { useStyles, type Colors } from '../theme/theme';
import { PAGE_IN, PAGE_OUT } from '../ui/motion';
import { PageHeader } from '../ui/Page';
import { Sheet, useSheetMotion } from '../ui/Sheet';
import { closePanel, closePanels, openPanel, usePanel, type Panel } from './panels';

const place = ({ x, y, width, height }: Rect) => ({ position: 'absolute' as const, left: x, top: y, width, height });

/**
 * Arranges the remote and everything else. On a phone other screens open over
 * the remote; on a foldable they sit beside it. The remote stays mounted
 * through both, so folding never interrupts what someone is doing.
 */
export function Shell() {
  const styles = useStyles(makeStyles);
  const { devices, connection, apps } = useAppleTV();
  const { kind, main, side, row, mirrored } = useAdaptiveLayout();
  const panel = usePanel();
  const appsMotion = useSheetMotion();
  const devicesMotion = useSheetMotion();
  const [pulling, setPulling] = useState(false);
  // Someone picked a device to add. Connecting to it must not take the panel away, because it may still ask for a code.
  const [picking, setPicking] = useState(false);

  const device = connection.state === 'connected' ? connection.device : null;
  const deviceType = device ? deviceKind(device) : null;
  const hasApps = device !== null && !isAirPlayTarget(device) && deviceType !== 'fire_tv';
  const nothingSaved = connection.state === 'disconnected' && devices.length === 0;

  useAppIconCache(device, apps);
  useEffect(() => {
    if (deviceType) track('device_connected', { kind: deviceType });
  }, [deviceType]);
  // The apps belong to a device that is gone.
  useEffect(() => {
    if (panel === 'apps' && !hasApps) closePanels();
  }, [panel, hasApps]);
  useEffect(() => {
    if (panel === null) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closePanel();
      return true;
    });
    return () => subscription.remove();
  }, [panel]);

  const rokuSession = connection.state === 'connected' ? connection.rokuSession ?? undefined : undefined;
  const entry = useTextEntry({
    enabled: hasApps,
    roku: deviceType === 'roku',
    rokuSessionId: rokuSession,
    sessionId: rokuSession ?? device?.id ?? '',
  });

  const adding = panel === 'add' || (panel === null && (picking || nothingSaved));
  const finishAdding = () => {
    setPicking(false);
    closePanels();
  };
  const addPanel = (
    <AddDevicePanel
      onPick={() => setPicking(true)}
      onDone={finishAdding}
      onBack={panel === 'add' ? () => { setPicking(false); closePanel(); } : nothingSaved ? undefined : finishAdding}
      onSettings={nothingSaved && panel === null ? () => openPanel('settings') : undefined}
    />
  );
  const render = (which: Panel) => {
    switch (which) {
      case 'settings': return <SettingsPanel onBack={closePanel} />;
      case 'colour': return <ColourPanel onBack={closePanel} />;
      case 'diagnostics': return <DiagnosticsPanel onBack={closePanel} />;
      case 'add': return addPanel;
      default: return null;
    }
  };

  // What stands beside the remote when nothing was opened.
  const beside: Panel = adding ? 'add' : panel ?? (hasApps ? 'apps' : 'devices');
  const page: Panel | null = adding ? 'add' : panel === 'apps' || panel === 'devices' ? null : panel;
  // A table's keyboard covers the lower half, and the text field is on the upper one.
  const avoid = entry.open && kind !== 'table';
  const covered = !side && (page !== null || panel !== null);

  return (
    <View style={styles.root}>
      <KeyboardAvoidingView enabled={avoid} behavior="padding" style={StyleSheet.absoluteFill}>
        <View style={[styles.main, { marginLeft: main.x, marginTop: main.y, width: main.width }, avoid ? null : styles.fixed, avoid ? null : { height: main.height }]}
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
            apps={side ? undefined : {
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
      </KeyboardAvoidingView>

      {side ? (
        <View style={[place(side), styles.clip]}>
          <Animated.View key={entry.open ? 'type' : beside} entering={PAGE_IN} style={styles.root}>
            {entry.open ? (
              <>
                <PageHeader title={`Type on ${device?.name ?? 'your TV'}`} onBack={entry.close} />
                <View style={styles.field}><TypeField entry={entry} /></View>
              </>
            ) : beside === 'apps' && device ? (
              <>
                <PageHeader title="Apps" />
                <AppsPanel device={device} active />
              </>
            ) : beside === 'devices' ? (
              <DevicesPanel onBack={panel === 'devices' && hasApps ? closePanel : undefined} />
            ) : render(beside)}
          </Animated.View>
        </View>
      ) : (
        <>
          {hasApps && device ? (
            <Sheet tall title="Apps" motion={appsMotion} open={panel === 'apps'} active={panel === 'apps' || pulling} onClose={closePanels}>
              <AppsPanel device={device} active={panel === 'apps' || pulling} onLaunch={closePanels} />
            </Sheet>
          ) : null}
          <Sheet title="Devices" motion={devicesMotion} open={panel === 'devices' && !adding} onClose={closePanels}>
            <DevicesPanel inSheet />
          </Sheet>
          {page ? (
            <Animated.View key={page} entering={PAGE_IN} exiting={PAGE_OUT} style={styles.page}>
              <View style={[place(main), styles.clip]}>
                <View style={styles.column}>{render(page)}</View>
              </View>
            </Animated.View>
          ) : null}
        </>
      )}
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.page },
  main: { flex: 1 },
  fixed: { flex: 0 },
  clip: { overflow: 'hidden' },
  page: { ...StyleSheet.absoluteFill, backgroundColor: c.page },
  column: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center' },
  field: { paddingHorizontal: 16 },
});
