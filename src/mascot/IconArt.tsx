import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import type { AppIconName } from '../settings/preferences';
import art from './art';

/** An app icon as launchers show it, before they round its corners. */
export function IconArt({ name, size }: { name: AppIconName; size: number }) {
  const { background, body, side, pupil, dots, accent, quiet } = art.colors[name];
  const { x, y, width, height, radius } = art.body;
  const centre = art.size / 2;
  const tilted = (down: number) => `translate(${centre} ${centre + down}) scale(${art.scale}) rotate(${art.tilt}) translate(${-centre} ${-centre})`;
  const circle = ({ x: cx, y: cy, r }: { x: number; y: number; r: number }, fill: string) => <Circle key={`${cx} ${cy}`} cx={cx} cy={cy} r={r} fill={fill} />;
  return (
    <Svg width={size} height={size} viewBox="18 18 72 72">
      <Rect width={art.size} height={art.size} fill={background} />
      <G transform={tilted(art.depth - art.rise)}><Rect x={x} y={y} width={width} height={height} rx={radius} fill={side} /></G>
      <G transform={tilted(-art.rise)}>
        <Rect x={x} y={y} width={width} height={height} rx={radius} fill={body} />
        {circle(art.eye, '#ffffff')}
        {art.dots.map(dot => circle(dot, dots))}
        {circle(art.iris, accent)}
        <Circle cx={art.pupil.x} cy={art.pupil.y} r={art.pupil.r} fill={pupil} />
        {circle(art.shine, '#ffffff')}
        {circle(art.left, dots)}
        {circle(art.middle, accent)}
        {circle(art.right, quiet)}
        <Path d={art.playPause.path} fill="#ffffff" transform={`translate(${art.middle.x} ${art.middle.y}) scale(${art.playPause.scale}) translate(-480 480)`} />
      </G>
    </Svg>
  );
}
