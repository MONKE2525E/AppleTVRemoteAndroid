import { useEffect, useState } from 'react';
import { BackHandler, StatusBar, StyleSheet, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { isMediaTarget } from '../appletv/deviceKinds';
import { useAppleTV } from '../appletv/useAppleTV';
import { loadThemePreferences, useInputMode } from '../settings/preferences';
import { closePanels, openPanel } from '../shell/panels';
import { SpeakerPicker } from '../speakers/PhoneAudioPanel';
import NativeAppSettings from '../specs/NativeAppSettings';
import { ThemeProvider } from '../theme/theme';
import { Sheet, SheetScroll, useSheetMotion } from '../ui/Sheet';
import { MiniTv } from './MiniTv';

/** What the notification it was opened from is about. Set by MiniRemoteActivity.kt. */
type Mode = 'tv' | 'phoneAudio';

/** The sheet needs this long to leave before its window goes. */
const CLOSE_MS = 260;

export function MiniRemote({ mode }: { mode: Mode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // The colours come first, so it never opens in the default ones.
    const show = () => setReady(true);
    loadThemePreferences().then(show, show);
  }, []);
  if (!ready) return null;
  return (
    <GestureHandlerRootView style={styles.fill}>
      <SafeAreaProvider>
        <ThemeProvider>
          <StatusBar barStyle="light-content" />
          <MiniSheet mode={mode} />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function MiniSheet({ mode }: { mode: Mode }) {
  const { connection } = useAppleTV();
  const insets = useSafeAreaInsets();
  const motion = useSheetMotion();
  const [open, setOpen] = useState(true);
  const [remote, setRemote] = useState(false);
  const audio = mode === 'phoneAudio';
  const device = connection.state === 'disconnected' ? null : connection.device;
  const swipes = useInputMode() !== 'buttons';
  const window = useWindowDimensions();

  useEffect(() => {
    if (open) return;
    const timer = setTimeout(BackHandler.exitApp, CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (remote) setRemote(false);
      else setOpen(false);
      return true;
    });
    return () => subscription.remove();
  }, [remote]);

  const openApp = () => {
    if (audio) openPanel('phoneAudio');
    else closePanels();
    // Also closes this window. Leaving through BackHandler would close the app instead, now that it is in front.
    NativeAppSettings.openApp();
  };

  const whole = { label: 'Open TV Remote', onPull: openApp };
  const hasRemote = !audio && !remote && connection.state === 'connected' && !isMediaTarget(connection.device);
  const pull = {
    steps: hasRemote ? [{ label: 'Remote', onPull: () => setRemote(true) }, whole] : [whole],
    // On a phone lying on its side it has to scroll.
    anywhere: !audio && !remote && window.height > 480,
    titleOnly: remote && swipes,
  };

  return (
    <Sheet
      title={audio ? 'Phone audio' : device?.name ?? 'TV Remote'}
      motion={motion}
      open={open}
      onClose={() => setOpen(false)}
      pull={pull}
    >
      <SheetScroll contentContainerStyle={[styles.content, audio ? styles.pull : null, { paddingBottom: 20 + insets.bottom }]}>
        {audio ? <SpeakerPicker mini /> : <MiniTv remote={remote} swipes={swipes} onRemote={setRemote} />}
      </SheetScroll>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: 16 },
  // The first section sits right under the title.
  pull: { marginTop: -20 },
});
