import { useEffect, useRef } from 'react';
import { Keyboard, StyleSheet, TextInput, View } from 'react-native';
import { useColors, useStyles, type Colors } from '../theme/theme';
import { RoundButton } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { FONT, Text } from '../ui/Text';
import type { TextEntry } from './useTextEntry';

/** What you type here appears on the TV as you type it. */
export function TypeField({ entry }: { entry: TextEntry }) {
  const styles = useStyles(makeStyles);
  const colors = useColors();
  const { finishing, error, value, inputRef, close, onChangeText } = entry;
  const latest = useRef(close);
  latest.current = close;

  useEffect(() => {
    // Focusing before the layout settles can leave the keyboard down, so try twice.
    const timers = [60, 250].map(ms => setTimeout(() => inputRef.current?.focus(), ms));
    // Putting the keyboard away means typing is over.
    const hidden = Keyboard.addListener('keyboardDidHide', () => latest.current());
    return () => {
      timers.forEach(clearTimeout);
      hidden.remove();
    };
  }, [inputRef]);

  return (
    <View>
      <View style={styles.field}>
        <TextInput
          ref={inputRef}
          value={value}
          editable={!finishing && !error}
          onChangeText={onChangeText}
          onSubmitEditing={close}
          submitBehavior="blurAndSubmit"
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="done"
          accessibilityLabel="Text to send to TV"
          placeholder="Appears on your TV as you type"
          placeholderTextColor={colors.onSurfaceVariant}
          cursorColor={colors.primary}
          selectionColor={colors.primary}
          selectionHandleColor={colors.primary}
          underlineColorAndroid="transparent"
          style={styles.input}
        />
        {finishing ? <View accessibilityLabel="Sending" style={styles.busy}><Spinner size={24} /></View> : (
          <RoundButton icon="check" size={48} fill="primary" color="onPrimary" accessibilityLabel="Done typing" onPress={close} />
        )}
      </View>
      {error ? <Text variant="small" color="error" accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', minHeight: 64, borderRadius: 32, backgroundColor: c.well, paddingLeft: 24, paddingRight: 8, gap: 8 },
  input: { flex: 1, fontFamily: FONT.regular, fontSize: 18, color: c.onSurface, paddingVertical: 12 },
  busy: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  error: { marginTop: 8, marginHorizontal: 24 },
});
