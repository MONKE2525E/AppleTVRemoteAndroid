/**
 * Private Apple TV Remote
 *
 * @format
 */

import { useEffect, useState } from 'react';
import { StatusBar, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppUpdates } from './src/updates/AppUpdates';
import { initAnalytics } from './src/analytics/analytics';
import { SettingsScreen } from './src/settings/SettingsScreen';
import { RemoteScreen } from './src/remote/RemoteScreen';
import { PlaybackActivityPermission } from './src/appletv/PlaybackActivityPermission';
import { Onboarding } from './src/onboarding/Onboarding';
import { loadOnboarding, type OnboardingFlow } from './src/onboarding/state';
import { COLORS } from './src/animations/constants';

void initAnalytics();

function App() {
  const [flow, setFlow] = useState<OnboardingFlow>();

  useEffect(() => {
    void loadOnboarding().then(setFlow, () => setFlow('full'));
  }, []);

  return (
    <GestureHandlerRootView style={styles.flex}>
      <SafeAreaProvider>
        <StatusBar barStyle="light-content" />
        {/* Nothing that discovers devices or prompts may mount before setup is done. */}
        {flow === undefined ? (
          <View style={styles.blank} />
        ) : flow === 'none' ? (
          <>
            <RemoteScreen />
            <SettingsScreen />
            <AppUpdates />
            <PlaybackActivityPermission />
          </>
        ) : (
          <Onboarding flow={flow} onDone={() => setFlow('none')} />
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  blank: { flex: 1, backgroundColor: COLORS.background },
});

export default App;
