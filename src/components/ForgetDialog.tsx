import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { deviceKind } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo, DeviceKind } from '../appletv/types';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Text } from '../ui/Text';

const PAIRED_WITH_CODE: readonly DeviceKind[] = ['apple_tv', 'android_tv', 'fire_tv'];

interface ForgetDialogProps {
  /** Null means closed. */
  device: AppleTVDeviceInfo | null;
  onCancel: () => void;
  onConfirm: (device: AppleTVDeviceInfo) => void;
}

export function ForgetDialog({ device, onCancel, onConfirm }: ForgetDialogProps) {
  // The name stays on screen while the dialog fades out.
  const [shown, setShown] = useState(device);
  if (device && device !== shown) setShown(device);
  return (
    <Dialog
      visible={device !== null}
      onClose={onCancel}
      icon="delete"
      iconColor="error"
      title={`Forget ${shown?.name ?? ''}?`}
      actions={
        <>
          <Button label="Cancel" onPress={onCancel} style={styles.action} />
          <Button label="Forget" kind="danger" onPress={() => { if (device) onConfirm(device); }} style={styles.action} />
        </>
      }
    >
      <Text color="onSurfaceVariant" style={styles.text}>
        {shown && PAIRED_WITH_CODE.includes(deviceKind(shown)) ? "You'll need its code to add it again." : 'You can add it again later.'}
      </Text>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  action: { flex: 1 },
  text: { textAlign: 'center' },
});
