import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { kindLabel } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { ForgetDialog } from '../components/ForgetDialog';
import { DeviceIcon } from '../components/icons/DeviceIcons';
import { closePanels, openPanel, usePanel } from '../shell/panels';
import { phoneAudioSupported, usePhoneAudio } from '../speakers/phoneAudio';
import { useColors } from '../theme/theme';
import { Icon } from '../ui/Icon';
import { Row, Section } from '../ui/List';
import { Page } from '../ui/Page';
import { SheetScroll } from '../ui/Sheet';
import { deviceSections } from './deviceSections';

export function DevicesPanel({ onBack, inSheet = false }: { onBack?: () => void; inSheet?: boolean }) {
  const { devices, connection, commands } = useAppleTV();
  const { state: playing } = usePhoneAudio();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [forgetting, setForgetting] = useState<AppleTVDeviceInfo | null>(null);
  const currentId = connection.state === 'disconnected' ? null : connection.device?.id;

  // The list is there already. This only picks up new names and addresses.
  const panel = usePanel();
  // A sheet keeps its contents after it closes.
  const shown = !inSheet || panel === 'devices';
  useEffect(() => { if (shown) commands.refreshSavedDevices(); }, [commands, shown]);

  const choose = (device: AppleTVDeviceInfo) => {
    closePanels();
    // A failure is published as the connection state, which the remote shows.
    if (connection.state !== 'connected' || connection.device.id !== device.id) {
      commands.connect(device.id).catch(() => {});
    }
  };

  const content = (
    <>
      {deviceSections(devices).map(section => (
        <Section key={section.title} title={section.title}>
          {section.devices.map(device => {
            const selected = device.id === currentId;
            return (
              <Row
                key={device.id}
                title={device.name}
                detail={kindLabel(device)}
                leading={<DeviceIcon device={device} color={selected ? colors.onPrimaryContainer : colors.onSurface} />}
                selected={selected}
                trailing={selected ? <Icon name="check" color="onPrimaryContainer" /> : undefined}
                accessibilityHint="Hold to forget"
                onPress={() => choose(device)}
                onLongPress={() => setForgetting(device)}
              />
            );
          })}
        </Section>
      ))}
      <Section>
        {phoneAudioSupported ? (
          <Row
            icon="speaker"
            title="Phone audio"
            detail={playing ? `Playing on ${playing.name}` : "Play your phone's sound on a speaker"}
            onPress={() => openPanel('phoneAudio')}
          />
        ) : null}
        <Row icon="add" title="Add device" onPress={() => openPanel('add')} />
      </Section>
      <ForgetDialog
        device={forgetting}
        onCancel={() => setForgetting(null)}
        onConfirm={device => {
          setForgetting(null);
          void commands.forgetDevice(device.id);
        }}
      />
    </>
  );

  if (inSheet) {
    return (
      <SheetScroll contentContainerStyle={[styles.sheet, { paddingBottom: 16 + insets.bottom }]}>
        {content}
      </SheetScroll>
    );
  }
  return <Page title="Devices" onBack={onBack}>{content}</Page>;
}

// The first section sits right under the sheet's title.
const styles = StyleSheet.create({ sheet: { paddingHorizontal: 16, marginTop: -20 } });
