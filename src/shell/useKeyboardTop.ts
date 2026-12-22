import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';

/** Where the on-screen keyboard starts, measured from the top of the window, or null while it is away. */
export function useKeyboardTop(): number | null {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', event => setTop(event.endCoordinates.screenY));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setTop(null));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return top;
}
