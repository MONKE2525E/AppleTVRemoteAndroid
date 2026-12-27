import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { useAdaptiveLayout } from '../adaptive/useAdaptiveLayout';
import { isAnalyticsEnabled, setAnalyticsEnabled, sendTestError, track } from '../analytics/analytics';
import { isSpeaker } from '../appletv/deviceKinds';
import { clearAppCaches } from '../appletv/iconCache';
import { getPermissionStatus, requestPermission, type PermissionId, type PermissionStatus } from '../appletv/permissions';
import { useAppleTV } from '../appletv/useAppleTV';
import { ForgetDialog } from '../components/ForgetDialog';
import { DeviceIcon } from '../components/icons/DeviceIcons';
import { PlaybackPairing } from '../components/PlaybackPairing';
import { PRIVACY_URL, TERMS_URL } from '../onboarding/links';
import { closePanels, openPanel } from '../shell/panels';
import NativeAppSettings from '../specs/NativeAppSettings';
import NativeAppUpdates from '../specs/NativeAppUpdates';
import { SCHEMES } from '../theme/schemes';
import { useColors, useWallpaperPalettes } from '../theme/theme';
import { Button } from '../ui/Button';
import type { IconName } from '../ui/Icon';
import { ExternalMark, HeroRow, Row, Section, SegmentedRow, SwitchRow, Value } from '../ui/List';
import { Page } from '../ui/Page';
import { openAppUpdates } from '../updates/AppUpdates';
import {
  setHapticsEnabled, setInputMode, setRemoteSide, useHapticsEnabled, useInputMode,
  useMatchWallpaper, useRemoteSide, useSchemeName, type InputMode, type RemoteSide,
} from './preferences';

interface PermissionItem { id: PermissionId; title: string; icon: IconName }

const PERMISSIONS: PermissionItem[] = [
  { id: 'nearby', title: 'Nearby devices', icon: 'wifi_find' },
  { id: 'notifications', title: 'Notifications', icon: 'notifications' },
  ...(Platform.OS === 'android' && Number(Platform.Version) >= 36
    ? [{ id: 'liveUpdates' as const, title: 'Live Updates', icon: 'dynamic_feed' as const }]
    : []),
  { id: 'install', title: 'Install updates', icon: 'apk_install' },
];

const INPUT_MODES: readonly { value: InputMode; label: string; icon: IconName }[] = [
  { value: 'swipe', label: 'Swipe pad', icon: 'swipe' },
  { value: 'buttons', label: 'Buttons', icon: 'gamepad' },
];

const SIDES: readonly { value: RemoteSide; label: string; icon: IconName }[] = [
  { value: 'left', label: 'Left side', icon: 'arrow_back' },
  { value: 'right', label: 'Right side', icon: 'arrow_forward' },
];

export function SettingsPanel({ onBack }: { onBack: () => void }) {
  const [statuses, setStatuses] = useState<Partial<Record<PermissionId, PermissionStatus>>>({});
  const [shareDiagnostics, setShareDiagnostics] = useState(isAnalyticsEnabled());
  const [updateNotifications, setUpdateNotifications] = useState(true);
  const [version, setVersion] = useState<string | null>(null);
  const [testStatus, setTestStatus] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [confirmForget, setConfirmForget] = useState(false);
  const [cacheCleared, setCacheCleared] = useState(false);
  const inputMode = useInputMode();
  const haptics = useHapticsEnabled();
  const remoteSide = useRemoteSide();
  const layout = useAdaptiveLayout();
  const scheme = useSchemeName();
  const matchWallpaper = useMatchWallpaper();
  const palettes = useWallpaperPalettes();
  const colors = useColors();
  const { connection, devices, commands } = useAppleTV();

  const testError = async () => {
    setTesting(true);
    setTestStatus(null);
    try {
      await sendTestError();
      setTestStatus('Test report sent.');
    } catch (error) {
      setTestStatus((error as Error).message || 'Could not send the test report.');
    } finally {
      setTesting(false);
    }
  };

  const refresh = useCallback(async () => {
    const entries = await Promise.all(PERMISSIONS.map(async ({ id }) => [id, await getPermissionStatus(id)] as const));
    setStatuses(Object.fromEntries(entries));
  }, []);

  // Grants happen in system screens; re-read them whenever the app returns.
  useEffect(() => {
    void refresh();
    void NativeAppUpdates.getUpdateNotificationsEnabled().then(setUpdateNotifications, () => {});
    void NativeAppSettings.getAppInfo().then(
      info => setVersion((info as { version?: string }).version ?? null),
      () => {},
    );
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  const request = async (id: PermissionId) => {
    const status = await requestPermission(id);
    track('permission_requested', { permission: id, result: status });
    setStatuses(current => ({ ...current, [id]: status }));
  };

  const connected = connection.state === 'connected' ? connection.device : null;
  const speaker = connected ? isSpeaker(connected) : false;

  const permissionTrailing = ({ id, title }: PermissionItem) => {
    const status = statuses[id];
    if (status === undefined) return null;
    if (status === 'notRequired') return <Value>Not needed</Value>;
    if (status === 'granted') return <Value>Allowed</Value>;
    return <Button small kind="tonal" label="Allow" accessibilityLabel={`Allow ${title.toLowerCase()}`} onPress={() => void request(id)} />;
  };

  return (
    <>
      <Page title="Settings" onBack={onBack}>
        {connected ? (
          <Section>
            <HeroRow title={connected.name} detail="Connected" leading={<DeviceIcon device={connected} size={22} color={colors.onPrimary} />} />
            {connected.model ? <Row icon={speaker ? 'speaker' : 'tv'} title="Model" detail={connected.model} /> : null}
            <Row icon="lan" title="Address" detail={`${connected.address}:${connected.port}`} />
            {connection.state === 'connected' && !connection.airplayPaired ? (
              <PlaybackPairing key={connected.id} kind="row" deviceId={connected.id} deviceName={connected.name} />
            ) : null}
            <Row icon="delete" danger title={`Forget this ${speaker ? 'speaker' : 'TV'}`} onPress={() => setConfirmForget(true)} />
          </Section>
        ) : (
          <Section>
            <Row icon="devices" title="Nothing connected" />
          </Section>
        )}

        <Section title="Remote">
          <SegmentedRow label="Remote layout" value={inputMode} options={INPUT_MODES} onChange={setInputMode} />
          {layout.kind !== 'single' ? <SegmentedRow label="Remote side" value={remoteSide} options={SIDES} onChange={setRemoteSide} /> : null}
          <SwitchRow icon="mobile_vibrate" title="Haptics" on={haptics} onChange={setHapticsEnabled} />
          <Row icon="swipe" title="How to use the swipe pad" detail="A short tour with your remote" onPress={() => openPanel('tour')} />
        </Section>

        <Section title="Permissions">
          {PERMISSIONS.map(item => <Row key={item.id} icon={item.icon} title={item.title} trailing={permissionTrailing(item)} />)}
        </Section>

        <Section title="Privacy">
          <SwitchRow
            icon="bar_chart"
            title="Share usage and crashes"
            detail="No device names or addresses"
            on={shareDiagnostics}
            onChange={value => { setShareDiagnostics(value); setAnalyticsEnabled(value); }}
          />
          <Row icon="policy" title="Privacy policy" accessibilityRole="link" onPress={() => void Linking.openURL(PRIVACY_URL)} trailing={<ExternalMark />} />
          <Row icon="description" title="Terms" accessibilityRole="link" onPress={() => void Linking.openURL(TERMS_URL)} trailing={<ExternalMark />} />
        </Section>

        <Section title="App">
          <Row
            icon="palette"
            title="Appearance"
            detail={matchWallpaper && palettes ? 'Matches wallpaper' : SCHEMES[scheme].name}
            onPress={() => openPanel('colour')}
          />
          <SwitchRow icon="notifications" title="Update notifications" detail="Check daily for new versions" on={updateNotifications} onChange={value => {
            setUpdateNotifications(value);
            NativeAppUpdates.setUpdateNotificationsEnabled(value);
            if (value) void request('notifications');
          }} />
          <Row icon="update" title="Check for updates" detail={version ? `Version ${version}` : undefined} onPress={openAppUpdates} />
          <Row
            icon="image"
            title="Saved apps and icons"
            trailing={cacheCleared ? <Value>Cleared</Value> : (
              <Button
                small
                kind="tonal"
                label="Clear"
                accessibilityLabel="Clear saved apps and icons"
                onPress={() => {
                  clearAppCaches(devices.map(device => device.id));
                  setCacheCleared(true);
                }}
              />
            )}
          />
          <Row icon="troubleshoot" title="Playback diagnostics" onPress={() => openPanel('diagnostics')} />
          {shareDiagnostics ? (
            <Row
              icon="bug_report"
              title="Send test crash report"
              detail={testing ? 'Sending…' : testStatus ?? undefined}
              disabled={testing}
              onPress={() => void testError()}
            />
          ) : null}
        </Section>
      </Page>
      <ForgetDialog
        device={confirmForget ? connected : null}
        onCancel={() => setConfirmForget(false)}
        onConfirm={device => {
          setConfirmForget(false);
          closePanels();
          commands.forgetDevice(device.id);
        }}
      />
    </>
  );
}
