export type Hand = 'right' | 'left';

export interface Take { name: string; label: string; title: string; detail: string }

const RETURN = 'Come back to where you started, then let go.';
const NORMAL = 'About three seconds, then let go.';

/** Label, prompt, detail, and how many times each hand does it. */
const MOVEMENTS: readonly [string, string, string, number][] = [
  ['left', 'Flick left', RETURN, 6],
  ['right', 'Flick right', RETURN, 6],
  ['up', 'Flick up', RETURN, 6],
  ['down', 'Flick down', RETURN, 6],
  ['twistLeft', 'Twist to the left', `Roll it about 75 degrees. ${RETURN}`, 6],
  ['twistRight', 'Twist to the right', `Roll it about 75 degrees. ${RETURN}`, 6],
  ['stand', 'Stand the phone up', 'Then lay it back down and let go.', 6],
  ['left3', 'Flick left 3 times', 'Quickly, coming back each time.', 1],
  ['right3', 'Flick right 3 times', 'Quickly, coming back each time.', 1],
  ['up3', 'Flick up 3 times', 'Quickly, coming back each time.', 1],
  ['down3', 'Flick down 3 times', 'Quickly, coming back each time.', 1],
  ['noneStill', 'Hold it normally', NORMAL, 2],
  ['noneGrip', 'Shift your grip', NORMAL, 2],
  ['noneDrift', 'Point it around slowly', NORMAL, 2],
  ['noneSeat', 'Move around in your seat', NORMAL, 2],
  ['noneLower', 'Slowly lower it to your lap', 'Then let go.', 2],
];

/** The same mixed order every time, so a set can be continued after closing the app. */
export function plan(hand: Hand): Take[] {
  const takes = MOVEMENTS.flatMap(([label, title, detail, count]) =>
    Array.from({ length: count }, (_, i) => ({ name: `${hand}_${label}_${i + 1}`, label, title, detail })));
  let seed = hand === 'right' ? 11 : 29;
  for (let i = takes.length - 1; i > 0; i--) {
    seed = (seed * 48271) % 2147483647;
    const j = seed % (i + 1);
    [takes[i], takes[j]] = [takes[j], takes[i]];
  }
  return takes;
}
