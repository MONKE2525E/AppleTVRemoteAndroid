import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { kindLabel } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { ForgetDialog } from '../components/ForgetDialog';
import { DeviceIcon } from '../components/icons/DeviceIcons';
import { closePanels, openPanel } from '../shell/panels';
import { useColors } from '../theme/theme';
import { Icon } from '../ui/Icon';
import { Row, Section } from '../ui/List';
import { Page } from '../ui/Page';
import { deviceSections } from './deviceSections';

export function DevicesPanel({ onBack, inSheet = false }: { onBack?: () => void; inSheet?: boolean }) {
  const { devices, connection, commands } = useAppleTV();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [forgetting, setForgetting] = useState<AppleTVDeviceInfo | null>(null);
  const currentId = connection.state === 'disconnected' ? null : connection.device?.id;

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
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.sheet, { paddingBottom: 16 + insets.bottom }]}>
        {content}
      </ScrollView>
    );
  }
  return <Page title="Devices" onBack={onBack}>{content}</Page>;
}

// The first section sits right under the sheet's title.
const styles = StyleSheet.create({ sheet: { paddingHorizontal: 16, marginTop: -20 } });
