// Turns a wallpaper (pixels or one seed color) into a readable theme. Pure functions, unit tested.
function toHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, Math.min(1, s), l];
}

function toRgb(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}
const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

export function contrast(a, b) {
  const lum = (c) => {
    const [r, g, bl] = c.match(/\w\w/g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** Most characteristic color in RGBA pixel data: colorful mid-tones count the most. */
export function seedFromPixels(data) {
  const bins = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [h, s, l] = toHsl(data[i], data[i + 1], data[i + 2]);
    const w = s * s * (1 - Math.abs(2 * l - 1));
    if (w < 0.03) continue;
    const bin = bins[Math.floor(h / 15) % 24];
    bin.w += w; bin.r += data[i] * w; bin.g += data[i + 1] * w; bin.b += data[i + 2] * w;
  }
  const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
  if (!best.w) return '#808080'; // a black, white or grey wallpaper
  return hex([best.r, best.g, best.b].map((v) => Math.round(v / best.w)));
}

/** Dark theme built around the seed hue. Muted on purpose; text contrast is guaranteed. */
export function paletteFrom(seed) {
  const [h, s] = toHsl(...seed.match(/\w\w/g).map((x) => parseInt(x, 16)));
  const sat = s < 0.08 ? 0 : Math.max(0.28, Math.min(s, 0.6));
  const bg = hex(toRgb(h, sat * 0.55, 0.045));
  const lift = hex(toRgb(h, sat * 0.6, 0.11));
  let light = 0.66, accent = hex(toRgb(h, sat, light));
  while (contrast(accent, lift) < 5 && light < 0.9) accent = hex(toRgb(h, sat, (light += 0.03)));
  const channels = (ss, l) => toRgb(h, ss, l).join(' ');
  return {
    '--bg': bg, '--lift': lift, '--accent': accent,
    '--on-accent': hex(toRgb(h, sat * 0.6, 0.07)),
    '--text': hex(toRgb(h, sat * 0.25, 0.945)),
    '--muted': hex(toRgb(h, sat * 0.2, 0.66)),
    '--tint': channels(sat, 0.84), '--bar': channels(sat * 0.55, 0.085),
    '--wash-a': channels(sat, 0.38), '--wash-b': channels(sat * 0.9, 0.27),
  };
}
