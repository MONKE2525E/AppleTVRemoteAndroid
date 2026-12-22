import { StyleSheet, Text as NativeText, type TextProps } from 'react-native';
import { useColors, type Colors } from '../theme/theme';

/** Static cuts of Google Sans Flex in android/app/src/main/assets/fonts. Never combine with fontWeight. */
export const FONT = { regular: 'GoogleSansFlex-Regular', medium: 'GoogleSansFlex-Medium', semibold: 'GoogleSansFlex-SemiBold' } as const;

const variants = StyleSheet.create({
  display: { fontSize: 34, lineHeight: 40, fontFamily: FONT.semibold },
  headline: { fontSize: 24, lineHeight: 30, fontFamily: FONT.semibold },
  title: { fontSize: 22, lineHeight: 28, fontFamily: FONT.regular },
  body: { fontSize: 16, lineHeight: 24, fontFamily: FONT.regular },
  label: { fontSize: 16, lineHeight: 24, fontFamily: FONT.semibold },
  small: { fontSize: 14, lineHeight: 20, fontFamily: FONT.regular },
  section: { fontSize: 14, lineHeight: 20, fontFamily: FONT.semibold },
});

interface Props extends TextProps {
  variant?: keyof typeof variants;
  /** A colour role. Defaults to onSurface. */
  color?: keyof Colors;
}

export function Text({ variant = 'body', color = 'onSurface', style, ...rest }: Props) {
  const colors = useColors();
  return <NativeText {...rest} style={[variants[variant], { color: colors[color] }, style]} />;
}
