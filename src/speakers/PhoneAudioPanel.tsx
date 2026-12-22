import { Fragment, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { deviceKind, kindLabel } from '../appletv/deviceKinds';
import type { AppleTVDeviceInfo } from '../appletv/types';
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
import { homeTheaterSpeakers, mixAfter, mixOf, useGroups, whyAlone, type SpeakerGroup } from './groups';
import { answerExplanation, needsCode, playGroup, playOn, retry, setOnPhone, setSpeakerVolume, setVolume, stop, switchTo, usePhoneAudio, whyNot, type Notice, type PhoneAudioState, type SpeakerState } from './phoneAudio';
import { SoundCode } from './SoundCode';
import { SYSTEM_NAMES, speakersOf, systemOf, type SpeakerSystem } from './receivers';

const NOTICES: Record<Notice, string> = {
  taken: 'Stopped, because something else started playing or it was stopped at the speaker.',
  lost: "Stopped, because no speaker could be reached. Check that they're on and on the same Wi-Fi as this phone.",
  failed: "Your phone's sound couldn't be sent. Try again.",
  no_permission: "Android didn't allow it. Turn on the microphone permission for TV Remote in Android's settings, then try again. The microphone itself is never used.",
};

/** Sends what the phone is playing to a speaker or a group. */
export const PhoneAudioPanel = ({ onBack }: { onBack: () => void }) => <Page title="Phone audio" onBack={onBack}><SpeakerPicker /></Page>;

/** `mini` leaves out what isn't about where the sound goes now, and lets speakers join what is playing. */
export function SpeakerPicker({ mini = false }: { mini?: boolean }) {
  const styles = useStyles(makeStyles);
  const colors = useColors();
  const { devices, receivers, commands } = useAppleTV();
  const { state, starting, notice, explaining } = usePhoneAudio();
  /** The TV whose code is being asked for. It plays once that worked. */
  const [pairing, setPairing] = useState<AppleTVDeviceInfo | null>(null);
  /** It joins the others once its code worked, instead of taking over. */
  const [joining, setJoining] = useState(false);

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

  // A HomePod has no screen to show a code on.
  const enterCode = (id: string) => {
    const device = known.find(each => each.id === id);
    return device && deviceKind(device) !== 'homepod' ? () => askCode(device, false) : undefined;
  };
  const paired = (device: AppleTVDeviceInfo) => {
    if (state?.speakers.some(speaker => speaker.id === device.id)) retry(device.id);
    else if (joining) joinOrLeave(device);
    else void playOn(device);
  };
  const joinOrLeave = (device: AppleTVDeviceInfo) => {
    const mix = state && mixAfter(state, device, known);
    if (mix) switchTo(mix);
  };
  const askCode = (device: AppleTVDeviceInfo, join: boolean) => {
    setJoining(join);
    setPairing(device);
  };
  const isPlaying = (id: string) => (mini ? state?.speakers.some(speaker => speaker.id === id) === true : state?.id === id);
  // Nothing can join one that only plays alone.
  const alone = state?.speakers.length === 1 && known.some(device => device.id === state.speakers[0].id && whyAlone(device, receivers) !== null);
  /** Joins a speaker to what is playing, or takes it out. */
  const joinButton = (device: AppleTVDeviceInfo) => {
    if (!mini || !state || alone || state.system !== systemOf(device) || whyNot(device) || whyAlone(device, receivers)) return null;
    const inMix = isPlaying(device.id);
    if (inMix && state.speakers.length === 1) return null;
    return (
      <RoundButton
        icon={inMix ? 'close' : 'add'}
        size={44}
        fill={inMix ? null : 'surfaceContainerHigh'}
        color={inMix ? 'onPrimaryContainer' : 'onSurface'}
        disabled={starting !== null || mixAfter(state, device, known) === null}
        accessibilityLabel={inMix ? `Stop playing on ${device.name}` : `Also play on ${device.name}`}
        onPress={() => { if (!inMix && needsCode(device)) askCode(device, true); else joinOrLeave(device); }}
      />
    );
  };

  const lists = (['airplay', 'cast'] as SpeakerSystem[])
    .map(system => ({ system, speakers: speakersOf(system, receivers, devices) }))
    .filter(list => list.speakers.length > 0);

  return (
    <>
      {state ? <NowSending mini={mini} state={state} nameOf={nameOf} onEnterCode={enterCode} /> : null}
      {notice ? <Text color="error" accessibilityLiveRegion="polite" style={styles.notice}>{NOTICES[notice]}</Text> : null}
      <NearbyPermissionCard onGranted={() => { commands.stopDiscovery(); commands.startDiscovery(); }} />
      {mini && groups.length === 0 ? null : <Section title="Groups">
        {groups.map(group => {
          const selected = state?.id === group.id;
          const elsewhere = homeTheaterSpeakers(group, receivers);
          const noneLeft = elsewhere.length === group.speakers.length;
          const playing = new Set(mixOf(group, receivers).speakers.map(speaker => speaker.id));
          return (
            <Row
              key={group.id}
              title={group.name}
              detail={noneLeft
                ? `Plays through ${elsewhere[0].playsThrough}. Choose that instead`
                : `${SYSTEM_NAMES[group.system]}: ${group.speakers.filter(({ id }) => playing.has(id)).map(speaker => speaker.name).join(', ')}`}
              leading={<Icon name="speaker_group" color={selected ? 'onPrimaryContainer' : 'onSurface'} />}
              selected={selected}
              disabled={noneLeft || starting !== null}
              trailing={starting === group.id ? <Spinner size={20} /> : mini ? undefined : (
                <RoundButton icon="edit" size={44} fill={null} color={selected ? 'onPrimaryContainer' : 'onSurfaceVariant'} accessibilityLabel={`Edit ${group.name}`} onPress={() => edit(group)} />
              )}
              onPress={() => { if (!selected) void playGroup(group, receivers); }}
            />
          );
        })}
        {mini ? null : <Row icon="add" title="New group" detail={groups.length === 0 ? 'Play on several speakers at once' : undefined} onPress={() => edit(null)} />}
      </Section>}
      {lists.length === 0 ? <Text color="onSurfaceVariant" style={[styles.notice, styles.center]}>Looking for speakers…</Text> : null}
      {lists.map(({ system, speakers }) => (
        <Fragment key={system}>
          <Section title={SYSTEM_NAMES[system]}>
            {speakers.map(device => {
              const selected = isPlaying(device.id);
              const only = selected && (!mini || state?.speakers.length === 1);
              const problem = whyNot(device);
              const limit = mini && state?.system === system ? whyAlone(device, receivers) : null;
              return (
                <Row
                  key={device.id}
                  title={device.name}
                  detail={problem ?? limit ?? (needsCode(device) ? `${kindLabel(device)}, asks for a code first` : kindLabel(device))}
                  leading={<DeviceIcon device={device} color={selected ? colors.onPrimaryContainer : colors.onSurface} />}
                  selected={selected}
                  disabled={problem !== null || starting !== null}
                  trailing={starting === device.id ? <Spinner size={20} /> : joinButton(device) ?? (selected ? <Icon name="check" color="onPrimaryContainer" /> : undefined)}
                  onPress={problem || only ? undefined : () => { if (needsCode(device)) askCode(device, false); else void playOn(device); }}
                />
              );
            })}
          </Section>
          {mini && state && state.system !== system ? (
            <Text variant="small" color="onSurfaceVariant" style={styles.hint}>
              {`These can't play together with ${SYSTEM_NAMES[state.system]}. Picking one moves the sound there.`}
            </Text>
          ) : null}
        </Fragment>
      ))}
      {mini ? null : <Text variant="small" color="onSurfaceVariant" style={styles.note}>
        Speakers play up to 2 seconds behind your phone, and an Apple TV about 5. That's fine for music, but not for video.
      </Text>}
      <SoundCode device={pairing} onClose={() => setPairing(null)} onPaired={paired} />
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
    </>
  );
}

const SPEAKER_STATUS: Record<SpeakerState, string | null> = {
  playing: null,
  connecting: 'Connecting…',
  lost: "Can't reach it. Trying again…",
  slow: 'Too slow to play. Trying again…',
  locked: "Won't take sound from this phone yet",
  taken: 'Playing something else',
};

/** One line for everything that is playing. What goes wrong with one speaker of a group is said next to that speaker. */
function statusOf({ speakers, sound }: PhoneAudioState): string {
  const first = speakers[0]?.state ?? 'connecting';
  if (!speakers.some(speaker => speaker.state === 'playing')) return SPEAKER_STATUS[first] ?? 'Connecting…';
  if (sound === 'blocked') return "The app that's playing doesn't share its sound";
  return sound === 'quiet' ? 'Play something on your phone' : "Playing your phone's sound";
}

interface NowSendingProps {
  mini: boolean;
  state: PhoneAudioState;
  nameOf: (id: string) => string;
  /** Asks for a speaker's code, when it can show one. */
  onEnterCode: (id: string) => (() => void) | undefined;
}

function NowSending({ mini, state, nameOf, onEnterCode }: NowSendingProps) {
  const styles = useStyles(makeStyles);
  const { speakers, volume } = state;
  const only = speakers.length === 1 ? speakers[0] : null;
  const codeFor = (speaker: PhoneAudioState['speakers'][number]) => (speaker.state === 'locked' ? onEnterCode(speaker.id) : undefined);
  const onlyCode = only ? codeFor(only) : undefined;
  return (
    <>
      <View style={styles.card}>
        <Text variant="title">{state.name}</Text>
        <Text color="onSurfaceVariant" accessibilityLiveRegion="polite">{statusOf(state)}</Text>
        <View style={styles.slider}><VolumeSlider volume={volume} muted={volume === 0} onChange={setVolume} label={only ? 'Volume' : 'Group volume'} /></View>
        {only ? null : speakers.map(speaker => {
          const name = nameOf(speaker.id);
          const status = SPEAKER_STATUS[speaker.state];
          const code = codeFor(speaker);
          return (
            <View key={speaker.id} style={styles.speaker}>
              <View style={styles.speakerText}>
                <Text variant="section" numberOfLines={1} style={styles.speakerName}>{name}</Text>
                {status ? <Text variant="small" color="onSurfaceVariant" accessibilityLiveRegion="polite">{status}</Text> : null}
              </View>
              {speaker.state === 'taken' ? (
                <Button small kind="tonal" label="Play here again" accessibilityLabel={`Play on ${name} again`} onPress={() => retry(speaker.id)} />
              ) : code ? (
                <Button small kind="tonal" label="Enter code" accessibilityLabel={`Enter the code for ${name}`} onPress={code} />
              ) : (
                <VolumeSlider small volume={speaker.volume} muted={speaker.volume === 0} onChange={level => setSpeakerVolume(speaker.id, level)} label={`${name} volume`} />
              )}
            </View>
          );
        })}
        <View style={styles.buttons}>
          {only?.state === 'taken' ? <Button label="Play here again" kind="tonal" onPress={() => retry(only.id)} style={styles.action} /> : null}
          {onlyCode ? <Button label="Enter code" kind="tonal" onPress={onlyCode} style={styles.action} /> : null}
          <Button label="Stop" kind="filled" onPress={stop} style={styles.action} />
        </View>
      </View>
      {state.sound === 'blocked' ? (
        <Section>
          <Row icon="info" title="Nothing to send" detail="Some apps don't let other apps use their sound, so your speakers stay silent. Try playing it from another app." />
        </Section>
      ) : null}
      {mini ? null : (
        <Section>
          <SwitchRow title="Also play on this phone" on={state.onPhone} onChange={setOnPhone} />
        </Section>
      )}
    </>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  notice: { marginTop: 24, marginHorizontal: 16 },
  center: { textAlign: 'center' },
  note: { marginTop: 16, marginHorizontal: 16 },
  hint: { marginTop: 8, marginHorizontal: 16 },
  card: { marginTop: 24, padding: 20, borderRadius: 28, backgroundColor: c.well },
  slider: { marginTop: 16 },
  speaker: { marginTop: 16, gap: 8 },
  speakerText: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  speakerName: { flexShrink: 1 },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 16 },
  action: { flex: 1 },
});
