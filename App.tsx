import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { initAnalytics } from './src/analytics/analytics';
import { PlaybackActivityPermission } from './src/appletv/PlaybackActivityPermission';
import { Onboarding } from './src/onboarding/Onboarding';
import { loadOnboarding, type OnboardingFlow } from './src/onboarding/state';
import { loadThemePreferences } from './src/settings/preferences';
import { Shell } from './src/shell/Shell';
import { ThemeProvider, useColors } from './src/theme/theme';
import { AppUpdates } from './src/updates/AppUpdates';

void initAnalytics();

function Blank() {
  return <View style={[styles.flex, { backgroundColor: useColors().page }]} />;
}

function App() {
  const [flow, setFlow] = useState<OnboardingFlow>();

  useEffect(() => {
    // The colours come first, so the app never flashes the default ones.
    void loadThemePreferences().then(loadOnboarding).then(setFlow, () => setFlow('full'));
  }, []);

  return (
    <GestureHandlerRootView style={styles.flex}>
      <SafeAreaProvider>
        <ThemeProvider>
          {/* Nothing that discovers devices or prompts may mount before setup is done. */}
          {flow === undefined ? <Blank /> : flow === 'none' ? (
            <>
              <Shell />
              <AppUpdates />
              <PlaybackActivityPermission />
            </>
          ) : (
            <Onboarding flow={flow} onDone={() => setFlow('none')} />
          )}
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });

export default App;
