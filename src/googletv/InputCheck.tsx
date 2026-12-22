import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { appleTV } from '../appletv/client';
import { errorCode } from '../appletv/deviceKinds';
import type { AppInfo, AppleTVDeviceInfo } from '../appletv/types';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Spinner } from '../ui/Spinner';
import { Text } from '../ui/Text';
import { inputMethods, type InputMethod } from './inputs';
import { createSignal } from './signal';
import { updateGoogleTvSetup, useGoogleTvSetup } from './setup';

/** Long enough for the home screen to show, so a switch away from it is easy to see. */
const HOME_MS = 1500;

const requested = createSignal(false);
export const startInputCheck = () => requested.set(true);

type Stage =
  | { at: 'offer' }
  | { at: 'switching' | 'asking' | 'lost'; methods: InputMethod[]; found: AppInfo[] }
  | { at: 'done' | 'none' };

/**
 * Finds out whether this app can switch a Google TV's HDMI ports. The TV never says which input it shows, so the
 * person watching it does. Offered once when a TV is added.
 */
export function InputCheck({ device }: { device: AppleTVDeviceInfo }) {
  const setup = useGoogleTvSetup(device.id);
  const asked = requested.use();
  const visible = asked || (setup !== null && !setup.offered);
  const [stage, setStage] = useState<Stage>({ at: 'offer' });
  const run = useRef(0);

  useEffect(() => () => {
    run.current += 1;
    requested.set(false);
  }, [device.id]);

  const close = () => {
    run.current += 1;
    updateGoogleTvSetup(device.id, { offered: true });
    requested.set(false);
    setStage({ at: 'offer' });
  };

  const finish = (inputs: AppInfo[]) => {
    updateGoogleTvSetup(device.id, { offered: true, inputs });
    requested.set(true);
    setStage({ at: inputs.length > 0 ? 'done' : 'none' });
  };

  const tryPort = async (methods: InputMethod[], found: AppInfo[]) => {
    const mine = ++run.current;
    if (methods.length === 0) {
      finish([]);
      return;
    }
    setStage({ at: 'switching', methods, found });
    if (found.length === 0) {
      await appleTV.pressButton('HOME');
      await new Promise<void>(resolve => { setTimeout(resolve, HOME_MS); });
      if (mine !== run.current) return;
    }
    try {
      await appleTV.openOnTv(methods[0].ports[found.length]);
      if (mine === run.current) setStage({ at: 'asking', methods, found });
    } catch (error) {
      if (mine !== run.current) return;
      // Nothing on the TV opens inputs by link, so the other links would fail too.
      if (errorCode(error) === 'LINK_REFUSED') void tryPort(methods.filter(method => method.kind === 'key'), []);
      else setStage({ at: 'lost', methods, found });
    }
  };

  const answer = (yes: boolean) => {
    if (stage.at !== 'asking') return;
    const { methods, found } = stage;
    const port = found.length + 1;
    if (yes) {
      const next = [...found, { name: `HDMI ${port}`, bundleId: methods[0].ports[port - 1] }];
      if (port === 4) finish(next);
      else void tryPort(methods, next);
    } else if (found.length >= 2) finish(found);
    // One match isn't proof: a wrong link can bring up whichever input was used last.
    else void tryPort(methods.slice(1), []);
  };

  const port = 'found' in stage ? stage.found.length + 1 : 1;
  const view = {
    offer: {
      title: 'Add HDMI ports?',
      text: `See if you can switch ${device.name} between its HDMI ports from here. It will change inputs while you say what it shows.`,
      actions: (
        <>
          <Button label="Not now" onPress={close} style={styles.action} />
          <Button label="Start" kind="filled" onPress={() => void tryPort(inputMethods(device.model), [])} style={styles.action} />
        </>
      ),
    },
    switching: { title: `Switching to HDMI ${port}`, text: 'Watch the TV.', actions: null },
    asking: {
      title: `Is the TV on HDMI ${port}?`,
      text: '"No signal" counts if nothing is plugged in there.',
      actions: (
        <>
          <Button label="No" onPress={() => answer(false)} style={styles.action} />
          <Button label="Yes" kind="filled" onPress={() => answer(true)} style={styles.action} />
        </>
      ),
    },
    lost: {
      title: 'Lost the TV',
      text: "Check that it's on, then try again.",
      actions: (
        <>
          <Button label="Stop" onPress={close} style={styles.action} />
          <Button label="Try again" kind="filled" onPress={() => { if ('methods' in stage) void tryPort(stage.methods, stage.found); }} style={styles.action} />
        </>
      ),
    },
    done: { title: 'HDMI ports added', text: "You'll find them above your apps.", actions: <Button label="Done" kind="filled" onPress={close} style={styles.action} /> },
    none: {
      title: "HDMI ports aren't available",
      text: "This TV doesn't let other apps switch its inputs. Everything else works.",
      actions: <Button label="OK" kind="filled" onPress={close} style={styles.action} />,
    },
  }[stage.at];

  return (
    <Dialog visible={visible} onClose={close} icon="settings_input_hdmi" title={view.title} actions={view.actions}>
      <Text color="onSurfaceVariant" style={styles.text}>{view.text}</Text>
      {stage.at === 'switching' ? <View style={styles.wait}><Spinner /></View> : null}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  action: { flex: 1 },
  text: { textAlign: 'center' },
  wait: { marginTop: 12 },
});
