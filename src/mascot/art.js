/** The remote with an eye for a D-pad. The app icons and their previews are both drawn from this. */
module.exports = {
  /** Android's adaptive icon canvas. Launchers show the middle 72 and never cut into the middle 66. */
  size: 108,
  tilt: 8,
  scale: 0.95,
  /** Moves the face up so that the face and the side together sit in the middle. */
  rise: 1.8,
  /** How far the side of the body shows below its face. */
  depth: 4,
  body: { x: 34, y: 22, width: 40, height: 64, radius: 15 },
  eye: { x: 54, y: 40.4, r: 17 },
  /** The D-pad's four directions. */
  dots: [{ x: 54, y: 26.3, r: 1.9 }, { x: 68.1, y: 40.4, r: 1.9 }, { x: 54, y: 54.5, r: 1.9 }, { x: 39.9, y: 40.4, r: 1.9 }],
  iris: { x: 56.4, y: 38, r: 9 },
  pupil: { x: 56.4, y: 38, r: 5.4 },
  shine: { x: 58.7, y: 35.7, r: 2.3 },
  left: { x: 41, y: 68.9, r: 5 },
  middle: { x: 54, y: 69.9, r: 7.2 },
  right: { x: 67, y: 68.9, r: 5 },
  /**
   * The mascot's mouth: the remote's bottom bar, in its order and proportions, curved into a smile.
   * The icons keep the plainer buttons above, because these symbols are lost at their size.
   */
  mouth: {
    play: { x: 41.2, y: 65.6, r: 5.6 },
    back: { x: 54, y: 71.6, r: 7.4 },
    home: { x: 66.8, y: 65.6, r: 5.6 },
  },
  /** play_pause from Material Symbols Rounded (Apache License 2.0), copied unchanged. Drawn on a 960 grid whose y runs from -960 to 0. */
  playPause: {
    scale: 0.0138,
    path: 'M204-336q-18 12-37 1.94-19-10.07-19-31.94v-229q0-20.87 19-30.94Q186-636 204-624l169 114q15 11.11 15 30.06Q388-461 373-451L204-336Zm365.82 48q-19.82 0-33.32-13.63Q523-315.25 523-335v-290q0-19.75 13.68-33.38Q550.35-672 570.18-672q19.82 0 33.32 13.62Q617-644.75 617-625v290q0 19.75-13.68 33.37Q589.65-288 569.82-288Zm195 0q-20.82 0-34.32-13.63Q717-315.25 717-335v-290q0-19.75 13.68-33.38Q744.35-672 765.18-672q19.82 0 33.32 13.62Q812-644.75 812-625v290q0 19.75-13.68 33.37Q784.65-288 764.82-288Z',
  },
  colors: {
    blue: { background: '#b0c6ff', body: '#1c1f29', side: '#00429b', pupil: '#10131c', dots: '#b0c6ff', accent: '#0058ca', quiet: '#4d5570' },
    violet: { background: '#cfbdff', body: '#211e28', side: '#5400cc', pupil: '#0f0d16', dots: '#cfbdff', accent: '#6e19ff', quiet: '#575066' },
    rose: { background: '#ffb1c3', body: '#2c1420', side: '#7a1a45', pupil: '#1b0a12', dots: '#ffb1c3', accent: '#bb0058', quiet: '#6a4a5a' },
    ember: { background: '#ffb59a', body: '#221f1e', side: '#a83900', pupil: '#100e0d', dots: '#ffb59a', accent: '#b84206', quiet: '#5e5450' },
    teal: { background: '#7fe8d3', body: '#1b2122', side: '#046b5c', pupil: '#090f10', dots: '#00dfc1', accent: '#04796a', quiet: '#4a5a5b' },
  },
};
