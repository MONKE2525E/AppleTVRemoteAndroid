import { StyleSheet, View } from 'react-native';
import { IconArt } from '../mascot/IconArt';
import { SCHEMES } from '../theme/schemes';
import { useStyles, type Colors } from '../theme/theme';
import { Press } from '../ui/Press';
import { Text } from '../ui/Text';
import { APP_ICON_NAMES, setAppIcon, useAppIcon } from './preferences';

/** The launcher icon choices, for a Section. */
export function AppIconRow() {
  const styles = useStyles(makeStyles);
  const current = useAppIcon();
  return (
    <View style={styles.card}>
      <View accessibilityRole="radiogroup" accessibilityLabel="App icon" style={styles.icons}>
        {APP_ICON_NAMES.map(name => {
          const on = name === current;
          return (
            <Press
              key={name}
              haptic="selection"
              accessibilityRole="radio"
              accessibilityLabel={`${SCHEMES[name].name} icon`}
              selected={on}
              checked={on}
              onPress={() => setAppIcon(name)}
              style={[styles.choice, on && styles.chosen]}
            >
              <View style={styles.icon}><IconArt name={name} size={ICON} /></View>
            </Press>
          );
        })}
      </View>
      <Text variant="small" color="onSurfaceVariant" style={styles.note}>Your home screen changes when you leave the app. If the icon is gone, add it again from your app list.</Text>
    </View>
  );
}

const ICON = 46;
const makeStyles = (c: Colors) => StyleSheet.create({
  card: { padding: 12, paddingBottom: 16, gap: 10, alignItems: 'center', borderRadius: 20, backgroundColor: c.well },
  icons: { flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'stretch', justifyContent: 'space-around', gap: 2 },
  choice: { padding: 3, borderWidth: 3, borderColor: 'transparent', borderRadius: 20 },
  chosen: { borderColor: c.primary },
  note: { textAlign: 'center' },
  icon: { borderRadius: 14, overflow: 'hidden' },
});
