import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet } from 'react-native';
import NativeAppUpdates from '../specs/NativeAppUpdates';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Spinner } from '../ui/Spinner';
import { Text } from '../ui/Text';

let openPanel: (() => void) | undefined;
export function openAppUpdates() { openPanel?.(); }
interface ReleaseStatus { available: boolean; installedVersion: string; versionName?: string; versionCode?: number; size?: number }

export function AppUpdates() {
  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState<ReleaseStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const checking = useRef(false);
  const installing = useRef(false);
  const loadingCache = useRef(false);
  const pendingNotification = useRef(false);
  const loadCachedUpdate = useCallback(() => {
    if (installing.current || loadingCache.current) return;
    loadingCache.current = true;
    setStatus(undefined);
    setError(undefined);
    setBusy(true);
    void NativeAppUpdates.getCachedUpdate()
      .then(result => setStatus(result as ReleaseStatus))
      .catch(() => setError('Could not load the update. Check again.'))
      .finally(() => { loadingCache.current = false; setBusy(false); });
  }, []);
  const check = useCallback(async (manual: boolean) => {
    if (manual) setVisible(true);
    if (checking.current || installing.current || loadingCache.current) return;
    checking.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await NativeAppUpdates.checkForUpdate() as ReleaseStatus;
      setStatus(result);
      if (result.available) setVisible(true);
    } catch (e) {
      if (manual) setError((e as Error).message || 'Could not check GitHub. Try again when you are online.');
    } finally {
      checking.current = false;
      setBusy(false);
      if (pendingNotification.current) {
        pendingNotification.current = false;
        loadCachedUpdate();
      }
    }
  }, [loadCachedUpdate]);
  useEffect(() => {
    openPanel = () => { void check(true); };
    const handleLink = (url: string | null | undefined) => {
      if (url !== 'tvremote://updates') return;
      setVisible(true);
      if (checking.current) pendingNotification.current = true;
      else loadCachedUpdate();
    };
    void Linking.getInitialURL().then(handleLink).catch(() => {});
    const links = Linking.addEventListener('url', event => handleLink(event.url));
    return () => { openPanel = undefined; links.remove(); };
  }, [check, loadCachedUpdate]);
  const install = async () => {
    if (!status?.versionCode || busy) return;
    installing.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await NativeAppUpdates.installUpdate(status.versionCode);
      setVisible(false);
    } catch (e) { setError((e as Error).message || 'Could not install the update.'); }
    finally { installing.current = false; setBusy(false); }
  };
  const close = () => setVisible(false);
  return (
    <Dialog
      visible={visible}
      onClose={close}
      icon="download"
      title="App updates"
      actions={status?.available ? (
        <>
          <Button label="Later" onPress={close} style={styles.action} />
          <Button label="Install update" kind="filled" disabled={busy} onPress={install} style={styles.action} />
        </>
      ) : (
        <>
          <Button label="Close" onPress={close} style={styles.action} />
          <Button label="Check again" kind="filled" disabled={busy} onPress={() => void check(true)} style={styles.action} />
        </>
      )}
    >
      {status ? <Text color="onSurfaceVariant" style={styles.text}>Installed version {status.installedVersion}</Text> : null}
      {status?.available ? (
        <Text color="onSurfaceVariant" style={styles.text}>Version {status.versionName} is available{status.size ? ` (${Math.ceil(status.size / 1024 / 1024)} MB)` : ''}. Android will ask you to confirm installation.</Text>
      ) : status ? <Text color="onSurfaceVariant" style={styles.text}>You have the latest published version.</Text> : null}
      {error ? <Text color="error" accessibilityRole="alert" style={styles.text}>{error}</Text> : null}
      {busy ? (
        <>
          <Spinner />
          <Text color="onSurfaceVariant" style={styles.text}>{installing.current ? 'Downloading and verifying update…' : 'Checking GitHub…'}</Text>
        </>
      ) : null}
      <Button small kind="text" label="Release notes on GitHub" onPress={() => NativeAppUpdates.openReleases()} />
    </Dialog>
  );
}
const styles = StyleSheet.create({
  action: { flex: 1 },
  text: { textAlign: 'center' },
});
