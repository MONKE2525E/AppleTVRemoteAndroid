const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { files, RES } = require('../scripts/app-icons.cjs');

test('the launcher icons match src/mascot/art.js', () => {
  for (const [name, text] of Object.entries(files())) expect(readFileSync(join(RES, name), 'utf8')).toBe(text);
});
