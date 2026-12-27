import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RemoteButton } from '../appletv/types';
import { triggerHaptic } from '../haptics/haptics';
import type { MascotState } from '../mascot/useMascot';
import type { Practice } from '../remote/SwipePad';

export type LessonId = 'tap' | 'swipe' | 'farther' | 'hold';

interface Lesson { id: LessonId; title: string; body: string; done: string }

export const LESSONS: readonly Lesson[] = [
  { id: 'tap', title: 'Tap to select', body: "Try it, anywhere around me.", done: 'Got it! On your TV, that presses OK.' },
  { id: 'swipe', title: 'Swipe to move', body: 'Up, down, left or right. A short one will do.', done: 'Nice. Each swipe moves one step.' },
  { id: 'farther', title: 'Swipe farther to keep going', body: "Slide right across, and don't lift your finger.", done: 'Whee! Long lists are easy now.' },
  { id: 'hold', title: 'Press and hold', body: 'Keep your finger still until you feel a buzz.', done: 'Perfect. That often opens more options.' },
];

/** Long enough to read the answer. */
const NEXT_AFTER_MS = 1900;

/** Walks through the lessons. Each one waits until its gesture has been done, then moves on by itself. */
export function useLessons(mascot: MascotState, active: boolean, onDone: () => void) {
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(false);
  const lesson = LESSONS[index];

  const pass = useCallback((after = 0) => {
    if (done) return;
    setDone(true);
    mascot.cheer(after);
  }, [done, mascot]);

  useEffect(() => {
    if (!active || !done) return;
    const timer = setTimeout(() => {
      if (index === LESSONS.length - 1) {
        onDone();
        return;
      }
      setIndex(index + 1);
      setDone(false);
    }, NEXT_AFTER_MS + (lesson.id === 'hold' ? 1000 : 0));
    return () => clearTimeout(timer);
  }, [active, done, index, lesson, onDone]);

  // Coming back to the tour starts it again.
  useEffect(() => {
    if (active) return;
    setIndex(0);
    setDone(false);
  }, [active]);

  const practice = useMemo<Practice>(() => ({
    finger: mascot.finger,
    press: (button: RemoteButton, again: boolean) => {
      triggerHaptic('light');
      if (button === 'SELECT') mascot.tap();
      else mascot.nudge(button);
      if (lesson.id === 'tap' ? button === 'SELECT' : lesson.id === 'swipe' ? button !== 'SELECT' : lesson.id === 'farther' && button !== 'SELECT' && again) pass();
    },
    hold: () => {
      mascot.hold();
      if (lesson.id === 'hold') pass(1000);
    },
  }), [lesson, mascot, pass]);

  return { lesson, index, done, practice };
}
