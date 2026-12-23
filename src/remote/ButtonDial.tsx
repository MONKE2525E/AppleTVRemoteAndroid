import { StyleSheet, View } from 'react-native';
import { appleTV } from '../appletv/client';
import { useStyles, type Colors } from '../theme/theme';
import { Icon } from '../ui/Icon';
import { Press } from '../ui/Press';
import { Text } from '../ui/Text';

const ARROWS = [
  { button: 'UP', label: 'Up', icon: 'keyboard_arrow_up', x: 1, y: 0 },
  { button: 'DOWN', label: 'Down', icon: 'keyboard_arrow_down', x: 1, y: 2 },
  { button: 'LEFT', label: 'Left', icon: 'keyboard_arrow_left', x: 0, y: 1 },
  { button: 'RIGHT', label: 'Right', icon: 'keyboard_arrow_right', x: 2, y: 1 },
] as const;

/** Four arrows around OK. */
export function ButtonDial({ radius, centre }: { radius: number; centre: number }) {
  const styles = useStyles(makeStyles);
  const size = radius * 2;
  const arrow = size * 0.296;
  const ok = size * 0.408;
  return (
    <View style={[styles.dial, { width: size, height: size, borderRadius: radius, marginLeft: -radius, top: centre - radius }]}>
      {ARROWS.map(({ button, label, icon, x, y }) => (
        <Press
          key={button}
          accessibilityLabel={label}
          radius={arrow / 2}
          onPress={() => { appleTV.pressButton(button); }}
          onHold={down => appleTV.followHold(button, down)}
          style={[styles.part, { width: arrow, height: arrow, left: (x * (size - arrow)) / 2, top: (y * (size - arrow)) / 2 }]}
        >
          <Icon name={icon} size={32} />
        </Press>
      ))}
      <Press
        accessibilityLabel="Select"
        haptic="medium"
        radius={ok / 2}
        pressedRadius={ok * 0.3}
        onPress={() => { appleTV.pressButton('SELECT'); }}
        onLongPress={() => { appleTV.holdButton('SELECT'); }}
        style={[styles.part, styles.ok, { width: ok, height: ok, left: (size - ok) / 2, top: (size - ok) / 2 }]}
      >
        <Text variant="label" style={styles.okText}>OK</Text>
      </Press>
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  dial: { position: 'absolute', left: '50%', backgroundColor: c.surfaceContainerHigh },
  part: { position: 'absolute' },
  ok: { backgroundColor: c.well },
  okText: { fontSize: 18 },
});
