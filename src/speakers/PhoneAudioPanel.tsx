import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { kindLabel } from '../appletv/deviceKinds';
import { useAppleTV } from '../appletv/useAppleTV';
import { DeviceIcon } from '../components/icons/DeviceIcons';
import { NearbyPermissionCard } from '../components/NearbyPermissionCard';
import { VolumeSlider } from '../remote/VolumeSlider';
import { openPanel } from '../shell/panels';
import { useColors, useStyles, type Colors } from '../theme/theme';
import { Button, RoundButton } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { Row, Section, SwitchRow } from '../ui/List';
import { Page } from '../ui/Page';
import { Spinner } from '../ui/Spinner';
import { Text } from '../ui/Text';
import { setEditing } from './GroupPanel';
import { homeTheaterSpeakers, useGroups, type SpeakerGroup } from './groups';
import { answerExplanation, playGroup, playOn, retry, setOnPhone, setSpeakerVolume, setVolume, stop, usePhoneAudio, whyNot, type Notice, type PhoneAudioState, type SpeakerState } from './phoneAudio';
import { SYSTEM_NAMES, speakersOf, type SpeakerSystem } from './receivers';

const NOTICES: Record<Notice, string> = {
  taken: 'Stopped, because something else started playing or it was stopped at the speaker.',
  lost: "Stopped, because no speaker could be reached. Check that they're on and on the same Wi-Fi as this phone.",
  failed: "Your phone's sound couldn't be sent. Try again.",
  no_permission: "Android didn't allow it. Turn on the microphone permission for TV Remote in Android's settings, then try again. The microphone itself is never used.",
};

/** Sends what the phone is playing to a speaker or a group. */
export function PhoneAudioPanel({ onBack }: { onBack: () => void }) {
  const styles = useStyles(makeStyles);
  const colors = useColors();
  const { devices, receivers, commands } = useAppleTV();
  const { state, starting, notice, explaining } = usePhoneAudio();

  useEffect(() => {
    commands.startDiscovery();
    return () => commands.stopDiscovery();
  }, [commands]);

  const groups = useGroups();
  const edit = (group: SpeakerGroup | null) => {
    setEditing(group);
    openPanel('group');
  };
  const known = [...receivers, ...devices];
  const nameOf = (id: string) =>
    (groups.find(group => group.id === state?.id)?.speakers.find(speaker => speaker.id === id) ?? known.find(device => device.id === id))?.name ?? 'Speaker';

  const lists = (['airplay', 'cast'] as SpeakerSystem[])
    .map(system => ({ system, speakers: speakersOf(system, receivers, devices) }))
    .filter(list => list.speakers.length > 0);

  return (
    <Page title="Phone audio" onBack={onBack}>
      {state ? <NowSending state={state} nameOf={nameOf} /> : null}
      {notice ? <Text color="error" accessibilityLiveRegion="polite" style={styles.notice}>{NOTICES[notice]}</Text> : null}
      <NearbyPermissionCard onGranted={() => { commands.stopDiscovery(); commands.startDiscovery(); }} />
      <Section title="Groups">
        {groups.map(group => {
          const selected = state?.id === group.id;
          const elsewhere = homeTheaterSpeakers(group, receivers);
          const noneLeft = elsewhere.length === group.speakers.length;
          return (
            <Row
              key={group.id}
              title={group.name}
              detail={noneLeft
                ? `Plays through ${elsewhere[0].playsThrough}. Choose that instead`
                : `${SYSTEM_NAMES[group.system]}: ${group.speakers.filter(({ id }) => !elsewhere.some(device => device.id === id)).map(speaker => speaker.name).join(', ')}`}
              leading={<Icon name="speaker_group" color={selected ? 'onPrimaryContainer' : 'onSurface'} />}
              selected={selected}
              disabled={noneLeft || starting !== null}
              trailing={starting === group.id ? <Spinner size={20} /> : (
                <RoundButton icon="edit" size={44} fill={null} color={selected ? 'onPrimaryContainer' : 'onSurfaceVariant'} accessibilityLabel={`Edit ${group.name}`} onPress={() => edit(group)} />
              )}
              onPress={() => { if (!selected) void playGroup(group, receivers); }}
            />
          );
        })}
        <Row icon="add" title="New group" detail={groups.length === 0 ? 'Play on several speakers at once' : undefined} onPress={() => edit(null)} />
      </Section>
      {lists.length === 0 ? <Text color="onSurfaceVariant" style={[styles.notice, styles.center]}>Looking for speakers…</Text> : null}
      {lists.map(({ system, speakers }) => (
        <Section key={system} title={SYSTEM_NAMES[system]}>
          {speakers.map(device => {
            const selected = state?.id === device.id;
            const problem = whyNot(device);
            return (
              <Row
                key={device.id}
                title={device.name}
                detail={problem ?? kindLabel(device)}
                leading={<DeviceIcon device={device} color={selected ? colors.onPrimaryContainer : colors.onSurface} />}
                selected={selected}
                disabled={problem !== null || starting !== null}
                trailing={starting === device.id ? <Spinner size={20} /> : selected ? <Icon name="check" color="onPrimaryContainer" /> : undefined}
                onPress={problem || selected ? undefined : () => void playOn(device)}
              />
            );
          })}
        </Section>
      ))}
      <Text variant="small" color="onSurfaceVariant" style={styles.note}>
        Speakers play up to 2 seconds behind your phone. That's fine for music, but not for video.
      </Text>
      <Dialog
        visible={explaining !== null}
        onClose={() => answerExplanation(false)}
        icon="speaker"
        title="Android will ask you first"
        actions={
          <>
            <Button label="Cancel" onPress={() => answerExplanation(false)} style={styles.action} />
            <Button label="Continue" kind="filled" onPress={() => answerExplanation(true)} style={styles.action} />
          </>
        }
      >
        <Text color="onSurfaceVariant" style={styles.center}>
          To send your phone's sound, Android asks to record audio and to share your screen. TV Remote only takes the sound. It never uses the microphone or looks at your screen.
        </Text>
      </Dialog>
    </Page>
  );
}

const SPEAKER_STATUS: Record<SpeakerState, string | null> = {
  playing: null,
  connecting: 'Connecting…',
  lost: "Can't reach it. Trying again…",
  slow: 'Too slow to play. Trying again…',
  taken: 'Playing something else',
};

/** One line for everything that is playing. What goes wrong with one speaker of a group is said next to that speaker. */
function statusOf({ speakers, sound }: PhoneAudioState): string {
  const first = speakers[0]?.state ?? 'connecting';
  if (!speakers.some(speaker => speaker.state === 'playing')) return SPEAKER_STATUS[first] ?? 'Connecting…';
  if (sound === 'blocked') return "The app that's playing doesn't share its sound";
  return sound === 'quiet' ? 'Play something on your phone' : "Playing your phone's sound";
}

function NowSending({ state, nameOf }: { state: PhoneAudioState; nameOf: (id: string) => string }) {
  const styles = useStyles(makeStyles);
  const { speakers, volume } = state;
  const only = speakers.length === 1 ? speakers[0] : null;
  return (
    <>
      <View style={styles.card}>
        <Text variant="title">{state.name}</Text>
        <Text color="onSurfaceVariant" accessibilityLiveRegion="polite">{statusOf(state)}</Text>
        <View style={styles.slider}><VolumeSlider volume={volume} muted={volume === 0} onChange={setVolume} label={only ? 'Volume' : 'Group volume'} /></View>
        {only ? null : speakers.map(speaker => {
          const name = nameOf(speaker.id);
          const status = SPEAKER_STATUS[speaker.state];
          return (
            <View key={speaker.id} style={styles.speaker}>
              <View style={styles.speakerText}>
                <Text variant="section" numberOfLines={1} style={styles.speakerName}>{name}</Text>
                {status ? <Text variant="small" color="onSurfaceVariant" accessibilityLiveRegion="polite">{status}</Text> : null}
              </View>
              {speaker.state === 'taken' ? (
                <Button small kind="tonal" label="Play here again" accessibilityLabel={`Play on ${name} again`} onPress={() => retry(speaker.id)} />
              ) : (
                <VolumeSlider small volume={speaker.volume} muted={speaker.volume === 0} onChange={level => setSpeakerVolume(speaker.id, level)} label={`${name} volume`} />
              )}
            </View>
          );
        })}
        <View style={styles.buttons}>
          {only?.state === 'taken' ? <Button label="Play here again" kind="tonal" onPress={() => retry(only.id)} style={styles.action} /> : null}
          <Button label="Stop" kind="filled" onPress={stop} style={styles.action} />
        </View>
      </View>
      {state.sound === 'blocked' ? (
        <Section>
          <Row icon="info" title="Nothing to send" detail="Some apps don't let other apps use their sound, so your speakers stay silent. Try playing it from another app." />
        </Section>
      ) : null}
      <Section>
        <SwitchRow title="Also play on this phone" on={state.onPhone} onChange={setOnPhone} />
      </Section>
    </>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  notice: { marginTop: 24, marginHorizontal: 16 },
  center: { textAlign: 'center' },
  note: { marginTop: 16, marginHorizontal: 16 },
  card: { marginTop: 24, padding: 20, borderRadius: 28, backgroundColor: c.well },
  slider: { marginTop: 16 },
  speaker: { marginTop: 16, gap: 8 },
  speakerText: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  speakerName: { flexShrink: 1 },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 16 },
  action: { flex: 1 },
});
