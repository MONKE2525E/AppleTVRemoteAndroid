#!/usr/bin/env node
// Writes the launcher icons from src/mascot/art.js: node scripts/app-icons.cjs
const fs = require('node:fs');
const path = require('node:path');
const art = require('../src/mascot/art.js');

const n = value => String(Number(value.toFixed(3)));
const circle = ({ x, y, r }) => `M${n(x - r)},${n(y)}a${n(r)},${n(r)} 0 1 1 ${n(2 * r)},0a${n(r)},${n(r)} 0 1 1 ${n(-2 * r)},0z`;
const box = ({ x, y, width, height, radius: r }) => {
  const corner = (dx, dy) => `a${n(r)},${n(r)} 0 0 1 ${n(dx * r)},${n(dy * r)}`;
  const w = n(width - 2 * r);
  const h = n(height - 2 * r);
  return `M${n(x + r)},${n(y)}h${w}${corner(1, 1)}v${h}${corner(-1, 1)}h-${w}${corner(-1, -1)}v-${h}${corner(1, -1)}z`;
};
const fill = (color, ...shapes) => `<path android:fillColor="${color}" android:pathData="${shapes.join('')}" />`;
/** Shapes after the first are cut out of it. */
const cut = (color, ...shapes) => `<path android:fillColor="${color}" android:fillType="evenOdd" android:pathData="${shapes.join('')}" />`;
const symbol = color => {
  const { scale, path: data } = art.playPause;
  return `<group android:scaleX="${scale}" android:scaleY="${scale}" android:translateX="${n(art.middle.x - 480 * scale)}" android:translateY="${n(art.middle.y + 480 * scale)}">${fill(color, data)}</group>`;
};
const tilted = (down, ...parts) =>
  `<group android:pivotX="54" android:pivotY="54" android:rotation="${art.tilt}" android:scaleX="${art.scale}" android:scaleY="${art.scale}" android:translateY="${n(down)}">\n        ${parts.join('\n        ')}\n    </group>`;
const vector = (...groups) => `<!-- Written by scripts/app-icons.cjs. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${art.size}dp" android:height="${art.size}dp" android:viewportWidth="${art.size}" android:viewportHeight="${art.size}">
    ${groups.join('\n    ')}
</vector>
`;

function files() {
  const out = {};
  for (const [name, c] of Object.entries(art.colors)) {
    const id = name === 'blue' ? 'ic_launcher' : `ic_launcher_${name}`;
    out[`drawable/${id}_foreground.xml`] = vector(
      tilted(art.depth - art.rise, fill(c.side, box(art.body))),
      tilted(
        -art.rise,
        fill(c.body, box(art.body)),
        fill('#ffffff', circle(art.eye)),
        fill(c.dots, ...art.dots.map(circle), circle(art.left)),
        fill(c.accent, circle(art.iris), circle(art.middle)),
        fill(c.pupil, circle(art.pupil)),
        fill('#ffffff', circle(art.shine)),
        fill(c.quiet, circle(art.right)),
        symbol('#ffffff'),
      ),
    );
    out[`mipmap-anydpi-v26/${id}.xml`] = `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by scripts/app-icons.cjs. -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/${id}_background" />
    <foreground android:drawable="@drawable/${id}_foreground" />
    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />
</adaptive-icon>
`;
  }
  // Android colours this one itself, so everything but the shape is a hole.
  out['drawable/ic_launcher_monochrome.xml'] = vector(tilted(
    0,
    cut('#ffffff', box(art.body), circle(art.eye), circle(art.left), circle(art.middle), circle(art.right)),
    cut('#ffffff', circle(art.iris), circle(art.pupil)),
    fill('#ffffff', ...art.dots.map(circle), circle(art.shine)),
    symbol('#ffffff'),
  ));
  out['values/ic_launcher_background.xml'] = `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by scripts/app-icons.cjs. -->
<resources>
${Object.entries(art.colors).map(([name, c]) => `    <color name="ic_launcher${name === 'blue' ? '' : `_${name}`}_background">${c.background}</color>`).join('\n')}
</resources>
`;
  return out;
}

const RES = path.join(__dirname, '../android/app/src/main/res');
module.exports = { files, RES };
if (require.main === module) {
  for (const [name, text] of Object.entries(files())) fs.writeFileSync(path.join(RES, name), text);
}
