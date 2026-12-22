import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { appleTV } from '../appletv/client';
import { errorCode } from '../appletv/deviceKinds';
import type { AppInfo, AppleTVDeviceInfo } from '../appletv/types';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Text } from '../ui/Text';
import { createSignal } from './signal';
import { updateGoogleTvSetup, useGoogleTvSetup } from './setup';

const missing = createSignal<AppInfo | null>(null);

/** Opens an app, and has [MissingApp] say so when the TV has nothing that opens it. */
export async function openGoogleTvApp(app: AppInfo) {
  try {
    await appleTV.openOnTv(app.bundleId);
  } catch (error) {
    if (errorCode(error) === 'LINK_REFUSED') missing.set(app);
  }
}

export function MissingApp({ device }: { device: AppleTVDeviceInfo }) {
  const app = missing.use();
  const setup = useGoogleTvSetup(device.id);
  // The name stays on screen while the dialog fades out.
  const [shown, setShown] = useState(app);
  if (app && app !== shown) setShown(app);
  const hide = () => {
    if (app) updateGoogleTvSetup(device.id, { hidden: [...(setup?.hidden ?? []), app.bundleId] });
    missing.set(null);
  };
  return (
    <Dialog
      visible={app !== null}
      onClose={() => missing.set(null)}
      icon="tv"
      title={`Couldn't open ${shown?.name ?? ''}`}
      actions={
        <>
          <Button label="Keep it" onPress={() => missing.set(null)} style={styles.action} />
          <Button label="Hide it" kind="filled" onPress={hide} style={styles.action} />
        </>
      }
    >
      <Text color="onSurfaceVariant" style={styles.text}>{device.name} doesn't seem to have it.</Text>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  action: { flex: 1 },
  text: { textAlign: 'center' },
});
