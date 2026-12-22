import { StyleSheet, View } from 'react-native';
import { SCHEMES } from '../theme/schemes';
import { useWallpaperPalettes } from '../theme/theme';
import { Icon } from '../ui/Icon';
import { Row, Section, SegmentedRow, SwitchRow, type Segment } from '../ui/List';
import { Page } from '../ui/Page';
import {
  SCHEME_NAMES, setMatchWallpaper, setSchemeName, setThemeMode, useMatchWallpaper, useSchemeName,
  useThemeMode, type SchemeName, type ThemeMode,
} from './preferences';

const MODES: readonly Segment<ThemeMode>[] = [
  { value: 'light', label: 'Light', icon: 'light_mode' },
  { value: 'dark', label: 'Dark', icon: 'dark_mode' },
];

function Swatch({ name, mode }: { name: SchemeName; mode: ThemeMode }) {
  const scheme = SCHEMES[name][mode];
  return (
    <View style={styles.swatch}>
      <View style={[styles.half, { backgroundColor: scheme.primaryContainer }]} />
      <View style={styles.lower}>
        <View style={[styles.quarter, { backgroundColor: scheme.primary }]} />
        <View style={[styles.quarter, { backgroundColor: scheme.surfaceContainerHighest }]} />
      </View>
    </View>
  );
}

export function ColourPanel({ onBack }: { onBack: () => void }) {
  const mode = useThemeMode();
  const scheme = useSchemeName();
  const matchWallpaper = useMatchWallpaper();
  const palettes = useWallpaperPalettes();
  const matching = matchWallpaper && palettes !== null;
  return (
    <Page title="Colour" onBack={onBack}>
      <Section>
        <SegmentedRow label="Theme" value={mode} options={MODES} onChange={setThemeMode} />
        {palettes ? (
          <SwitchRow icon="wallpaper" title="Match wallpaper" detail="Uses your phone's colours" on={matchWallpaper} onChange={setMatchWallpaper} />
        ) : null}
      </Section>
      <Section title="Colour">
        {SCHEME_NAMES.map(name => {
          const on = !matching && name === scheme;
          return (
            <Row
              key={name}
              title={SCHEMES[name].name}
              leading={<Swatch name={name} mode={mode} />}
              trailing={on ? <Icon name="check" color="onPrimaryContainer" /> : null}
              accessibilityRole="radio"
              selected={on}
              checked={on}
              onPress={() => {
                setMatchWallpaper(false);
                setSchemeName(name);
              }}
            />
          );
        })}
      </Section>
    </Page>
  );
}

const styles = StyleSheet.create({
  swatch: { width: 40, height: 40, borderRadius: 20, overflow: 'hidden' },
  half: { height: 20 },
  lower: { flexDirection: 'row', height: 20 },
  quarter: { width: 20 },
});
