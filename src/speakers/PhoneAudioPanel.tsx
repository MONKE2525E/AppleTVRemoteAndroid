import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { deviceKind, kindLabel } from '../appletv/deviceKinds';
import { useAppleTV } from '../appletv/useAppleTV';
import { DeviceIcon } from '../components/icons/DeviceIcons';
import { NearbyPermissionCard } from '../components/NearbyPermissionCard';
import { VolumeSlider } from '../remote/VolumeSlider';
import { useColors, useStyles, type Colors } from '../theme/theme';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { Row, Section, SwitchRow } from '../ui/List';
import { Page } from '../ui/Page';
import { Spinner } from '../ui/Spinner';
import { Text } from '../ui/Text';
import { answerExplanation, playOn, retry, setOnPhone, setVolume, stop, usePhoneAudio, type Notice, type PhoneAudioState } from './phoneAudio';
import { SYSTEM_NAMES, speakersOf, type SpeakerSystem } from './receivers';

const NOTICES: Record<Notice, string> = {
  taken: 'Stopped, because the speaker was stopped or started playing something else.',
  lost: "Stopped, because the speaker couldn't be reached. Check that it's on and on the same Wi-Fi as this phone.",
  failed: "Your phone's sound couldn't be sent. Try again.",
  no_permission: "Android didn't allow it. Turn on the microphone permission for TV Remote in Android's settings, then try again. The microphone itself is never used.",
};

/** Sends what the phone is playing to a speaker. */
export function PhoneAudioPanel({ onBack }: { onBack: () => void }) {
  const styles = useStyles(makeStyles);
  const colors = useColors();
  const { devices, receivers, commands } = useAppleTV();
  const { state, starting, notice, explaining } = usePhoneAudio();

  useEffect(() => {
    commands.startDiscovery();
    return () => commands.stopDiscovery();
  }, [commands]);

  const lists = (['airplay', 'cast'] as SpeakerSystem[])
    .map(system => ({ system, speakers: speakersOf(system, receivers, devices) }))
    .filter(list => list.speakers.length > 0);

  return (
    <Page title="Phone audio" onBack={onBack}>
      {state ? <NowSending state={state} /> : null}
      {notice ? <Text color="error" accessibilityLiveRegion="polite" style={styles.notice}>{NOTICES[notice]}</Text> : null}
      <NearbyPermissionCard onGranted={() => { commands.stopDiscovery(); commands.startDiscovery(); }} />
      {lists.length === 0 ? <Text color="onSurfaceVariant" style={[styles.notice, styles.center]}>Looking for speakers…</Text> : null}
      {lists.map(({ system, speakers }) => (
        <Section key={system} title={SYSTEM_NAMES[system]}>
          {speakers.map(device => {
            const selected = state?.id === device.id;
            // An Apple TV wants a code before it takes sound from a phone.
            const locked = deviceKind(device) === 'apple_tv' && device.paired === false;
            return (
              <Row
                key={device.id}
                title={device.name}
                detail={locked ? 'Connect to it and choose Set up playback first' : kindLabel(device)}
                leading={<DeviceIcon device={device} color={selected ? colors.onPrimaryContainer : colors.onSurface} />}
                selected={selected}
                disabled={locked || starting !== null}
                trailing={starting === device.id ? <Spinner size={20} /> : selected ? <Icon name="check" color="onPrimaryContainer" /> : undefined}
                onPress={locked || selected ? undefined : () => void playOn(device)}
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

function NowSending({ state }: { state: PhoneAudioState }) {
  const styles = useStyles(makeStyles);
  const only = state.speakers[0];
  const status =
    only?.state === 'connecting' ? 'Connecting…'
    : only?.state === 'lost' ? "Can't reach it. Trying again…"
    : only?.state === 'taken' ? 'Playing something else'
    : state.sound === 'blocked' ? "The app that's playing doesn't share its sound"
    : state.sound === 'quiet' ? 'Play something on your phone'
    : "Playing your phone's sound";
  return (
    <>
      <View style={styles.card}>
        <Text variant="title">{state.name}</Text>
        <Text color="onSurfaceVariant" accessibilityLiveRegion="polite">{status}</Text>
        <View style={styles.slider}><VolumeSlider volume={state.volume} muted={state.volume === 0} onChange={setVolume} /></View>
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
  buttons: { flexDirection: 'row', gap: 8, marginTop: 16 },
  action: { flex: 1 },
});
