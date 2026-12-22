import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { kindLabel } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';
import { useAppleTV } from '../appletv/useAppleTV';
import { DeviceIcon } from '../components/icons/DeviceIcons';
import { closePanel } from '../shell/panels';
import { useColors, useStyles, type Colors } from '../theme/theme';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { CheckMark, Row, Section, SegmentedRow } from '../ui/List';
import { Page } from '../ui/Page';
import { FONT, Text } from '../ui/Text';
import { canJoin, deleteGroup, mixOf, newGroupId, onlyPlaysAlone, saveGroup, toGroupSpeaker, type GroupSpeaker, type SpeakerGroup } from './groups';
import { FIRST_VOLUME, stop, switchTo, needsCode, usePhoneAudio, whyNot } from './phoneAudio';
import { SoundCode } from './SoundCode';
import { speakersOf, SYSTEM_NAMES, type SpeakerSystem } from './receivers';

let editing: SpeakerGroup | null = null;
/** What the panel opens with: a saved group, or null for a new one. */
export const setEditing = (group: SpeakerGroup | null) => { editing = group; };

/** Names a group, picks its system and then who is in it. */
export function GroupPanel({ onBack }: { onBack: () => void }) {
  const styles = useStyles(makeStyles);
  const colors = useColors();
  const { devices, receivers, commands } = useAppleTV();
  const { state } = usePhoneAudio();
  const [group] = useState(editing);
  const [name, setName] = useState(group?.name ?? '');
  // Until something is picked, a new group follows whichever system has speakers to group.
  const [chosen, setSystem] = useState<SpeakerSystem | null>(group?.system ?? null);
  const system = chosen ?? (speakersOf('airplay', receivers, devices).length < 2 && speakersOf('cast', receivers, devices).length > 1 ? 'cast' : 'airplay');
  // One choice for each system, so looking at the other one loses nothing. Only the shown one is saved.
  const [picked, setPicked] = useState<Record<SpeakerSystem, GroupSpeaker[]>>({ airplay: [], cast: [], ...(group ? { [group.system]: group.speakers } : null) });
  /** The TV whose code is being asked for. It joins once that worked. */
  const [pairing, setPairing] = useState<AppleTVDeviceInfo | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    commands.startDiscovery();
    return () => commands.stopDiscovery();
  }, [commands]);

  const members = picked[system];
  const choices = speakersOf(system, receivers, [...devices, ...members]).filter(device => canJoin(device, system));
  const other: SpeakerSystem = system === 'airplay' ? 'cast' : 'airplay';
  const alsoOther = (device: AppleTVDeviceInfo) =>
    receivers.some(twin => twin.address === device.address && canJoin(twin, other));

  const toggle = (device: AppleTVDeviceInfo) => {
    setSystem(system);
    setPicked(current => ({
      ...current,
      [system]: current[system].some(speaker => speaker.id === device.id)
        ? current[system].filter(speaker => speaker.id !== device.id)
        : [...current[system], toGroupSpeaker(device)],
    }));
  };

  const save = async () => {
    const next: SpeakerGroup = { id: group?.id ?? newGroupId(), name: name.trim(), system, volume: group?.volume ?? FIRST_VOLUME, speakers: [...members].sort((a, b) => a.name.localeCompare(b.name)) };
    await saveGroup(next);
    // Speakers join and leave while the rest play on.
    if (state?.id === next.id) switchTo(mixOf(next, receivers));
    closePanel();
  };
  const remove = async () => {
    if (!group) return;
    setDeleting(false);
    if (state?.id === group.id) stop();
    await deleteGroup(group.id);
    closePanel();
  };

  return (
    <Page title={group ? 'Edit group' : 'New group'} onBack={onBack}>
      <View style={styles.field}>
        <TextInput
          accessibilityLabel="Group name"
          value={name}
          onChangeText={setName}
          placeholder="Name, like Kitchen"
          placeholderTextColor={colors.onSurfaceVariant}
          selectionColor={colors.primary}
          underlineColorAndroid="transparent"
          autoCapitalize="words"
          maxLength={40}
          returnKeyType="done"
          style={styles.input}
        />
      </View>
      <Section title="System">
        <SegmentedRow
          label="System"
          value={system}
          onChange={setSystem}
          options={[{ value: 'airplay', label: SYSTEM_NAMES.airplay }, { value: 'cast', label: SYSTEM_NAMES.cast }]}
        />
      </Section>
      <Text variant="small" color="onSurfaceVariant" style={styles.note}>
        A group uses one system. AirPlay and Google Cast speakers can't stay in time with each other.
      </Text>
      {choices.length > 0 ? (
        <Section title={`${SYSTEM_NAMES[system]} speakers and TVs`}>
          {choices.map(device => {
            const on = members.some(speaker => speaker.id === device.id);
            const problem = whyNot(device) ?? (onlyPlaysAlone(device, receivers) ? 'Only plays alone, because HomePods are its speakers' : null);
            const label = kindLabel(device);
            return (
              <Row
                key={device.id}
                title={device.name}
                detail={problem ?? (alsoOther(device) ? `${label}, also in ${SYSTEM_NAMES[other]}` : label)}
                leading={<DeviceIcon device={device} color={colors.onSurface} />}
                trailing={<CheckMark on={on} />}
                accessibilityRole="checkbox"
                checked={on}
                disabled={!on && problem !== null}
                onPress={() => { if (!on && needsCode(device)) setPairing(device); else toggle(device); }}
              />
            );
          })}
        </Section>
      ) : (
        <Text color="onSurfaceVariant" style={styles.empty}>{`Looking for ${SYSTEM_NAMES[system]} speakers…`}</Text>
      )}
      {members.length < 2 && choices.length > 0 ? (
        <Text variant="small" color="onSurfaceVariant" style={styles.note}>Pick at least 2.</Text>
      ) : null}
      <Button label="Save" kind="filled" disabled={name.trim() === '' || members.length < 2} onPress={() => { void save(); }} style={styles.save} />
      {group ? (
        <Section>
          <Row icon="delete" title="Delete group" danger onPress={() => setDeleting(true)} />
        </Section>
      ) : null}
      <SoundCode device={pairing} onClose={() => setPairing(null)} onPaired={toggle} />
      <Dialog
        visible={deleting}
        onClose={() => setDeleting(false)}
        icon="delete"
        iconColor="error"
        title={`Delete ${group?.name ?? ''}?`}
        actions={
          <>
            <Button label="Cancel" onPress={() => setDeleting(false)} style={styles.action} />
            <Button label="Delete" kind="danger" onPress={() => { void remove(); }} style={styles.action} />
          </>
        }
      >
        <Text color="onSurfaceVariant" style={styles.center}>The speakers themselves stay as they are.</Text>
      </Dialog>
    </Page>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  field: { marginTop: 24, minHeight: 60, borderRadius: 20, backgroundColor: c.well, justifyContent: 'center', paddingHorizontal: 20 },
  input: { fontSize: 18, paddingVertical: 12, color: c.onSurface, fontFamily: FONT.regular },
  note: { marginTop: 8, marginHorizontal: 16 },
  empty: { marginTop: 24, textAlign: 'center' },
  save: { marginTop: 24 },
  center: { textAlign: 'center' },
  action: { flex: 1 },
});
