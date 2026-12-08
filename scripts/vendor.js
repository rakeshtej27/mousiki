const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
fs.mkdirSync(path.join(root, 'www/vendor'), { recursive: true });
for (const [from, to] of [
  ['node_modules/hls.js/dist/hls.light.min.js', 'www/vendor/hls.min.js'],
  ['node_modules/hls.js/LICENSE', 'www/vendor/hls.LICENSE.txt'],
  ['node_modules/@capacitor/core/dist/capacitor.js', 'www/vendor/capacitor.js'],
  ...['latin', 'latin-ext', 'greek', 'cyrillic'].map((s) => [`node_modules/@fontsource-variable/manrope/files/manrope-${s}-wght-normal.woff2`, `www/vendor/manrope-${s}.woff2`]),
  ['node_modules/@fontsource-variable/manrope/LICENSE', 'www/vendor/manrope.LICENSE.txt'],
]) fs.copyFileSync(path.join(root, from), path.join(root, to));
console.log('vendor files copied');
