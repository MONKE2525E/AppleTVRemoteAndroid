import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useAdaptiveLayout } from '../adaptive/useAdaptiveLayout';
import { useKeyboardTop } from '../shell/useKeyboardTop';
import { useStyles, type Colors } from '../theme/theme';
import { Icon, type IconName } from './Icon';
import { POP_IN } from './motion';
import { Text } from './Text';

interface DialogProps {
  visible: boolean;
  onClose: () => void;
  icon?: IconName;
  iconColor?: keyof Colors;
  title: string;
  children?: ReactNode;
  /** One or two Buttons, side by side. */
  actions?: ReactNode;
}

/** Centred on the phone, or inside one half of a foldable so the hinge never crosses it. */
export function Dialog({ visible, onClose, icon, iconColor = 'primary', title, children, actions }: DialogProps) {
  const styles = useStyles(makeStyles);
  const { side, main } = useAdaptiveLayout();
  const area = side ?? main;
  const keyboardTop = useKeyboardTop();
  // Ends where the keyboard starts, unless the keyboard covers all of it, like the lower half of a folded phone.
  const room = keyboardTop === null ? area.height : keyboardTop - area.y;
  const height = room > 0 ? Math.min(area.height, room) : area.height;
  return (
    <Modal transparent visible={visible} animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.scrim}>
        <Pressable accessibilityLabel="Close" style={StyleSheet.absoluteFill} onPress={onClose} />
        <View pointerEvents="box-none" style={[styles.area, { left: area.x, top: area.y, width: area.width, height }]}>
          <Animated.View entering={POP_IN} accessibilityViewIsModal style={styles.card}>
            {/* A new title is a new step. Reusing the scroll view kept the old step's height as its clip on Android. */}
            <ScrollView key={title} style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
              {icon ? <Icon name={icon} color={iconColor} /> : null}
              <Text variant="headline" accessibilityRole="header" style={styles.title}>{title}</Text>
              {children}
            </ScrollView>
            {actions ? <View style={styles.actions}>{actions}</View> : null}
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const makeStyles = (c: Colors) => StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  area: { position: 'absolute', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 340, maxHeight: '100%', borderRadius: 32, backgroundColor: c.surfaceContainerHigh, paddingTop: 26, paddingHorizontal: 24, paddingBottom: 20 },
  scroll: { flexGrow: 0 },
  content: { alignItems: 'center', gap: 10 },
  title: { textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 24 },
});
