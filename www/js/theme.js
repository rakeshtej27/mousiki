// Theme choice. localStorage is used so the colors apply before the first paint.
import { paletteFrom, seedFromPixels } from './palette.js';

export const THEMES = [
  // id, name, backdrop, accent
  ['moss', 'Moss', '#0f2119', '#86c9a2'],
  ['onyx', 'Onyx', '#000000', '#9fd6b4'],
  ['tide', 'Tide', '#101c28', '#8fbbe0'],
  ['ember', 'Ember', '#231810', '#dfaa73'],
  ['plum', 'Plum', '#1f1626', '#c3a3d8'],
  ['paper', 'Paper', '#eef0ea', '#23684a'],
];

const read = (key, fallback) => { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* not saved */ } };

export const look = {
  theme: read('theme', 'moss'),
  surface: read('surface', 'glass'),
  backdrop: read('backdrop', 'on'),
  // {seed, image, source: 'system' | 'picked'}
  wallpaper: (() => { try { return JSON.parse(read('wallpaper', 'null')); } catch { return null; } })(),
};

let appliedVars = [];
export function applyLook(change = {}) {
  Object.assign(look, change);
  if (look.theme === 'wallpaper' && !look.wallpaper) look.theme = 'moss';
  if (look.theme !== 'wallpaper' && !THEMES.some(([id]) => id === look.theme)) look.theme = 'moss';
  const root = document.documentElement;
  for (const name of appliedVars) root.style.removeProperty(name);
  appliedVars = [];
  let image = '';
  if (look.theme === 'wallpaper') {
    for (const [name, value] of Object.entries(paletteFrom(look.wallpaper.seed))) {
      root.style.setProperty(name, value);
      appliedVars.push(name);
    }
    if (look.backdrop === 'on' && look.wallpaper.image) image = look.wallpaper.image;
  }
  if (image) { root.style.setProperty('--wallpaper', `url("${image}")`); appliedVars.push('--wallpaper'); }
  root.dataset.theme = look.theme;
  root.dataset.surface = look.surface;
  root.dataset.backdrop = image ? 'image' : 'plain';
  write('theme', look.theme);
  write('surface', look.surface);
  write('backdrop', look.backdrop);
  write('wallpaper', JSON.stringify(look.wallpaper));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim());
}

/** Read colors from an image (Blob or data URL) and keep a small copy for the backdrop. */
async function analyse(source) {
  const blob = typeof source === 'string' ? await (await fetch(source)).blob() : source;
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 720 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return { seed: seedFromPixels(g.getImageData(0, 0, canvas.width, canvas.height).data), image: canvas.toDataURL('image/jpeg', 0.78) };
}

export async function useImage(file) {
  applyLook({ theme: 'wallpaper', wallpaper: { ...(await analyse(file)), source: 'picked' } });
}

/** Ask the operating system. Resolves null where it does not allow this (iOS, TVs without it, browsers). */
export async function systemWallpaper() {
  try {
    if (window.mousikiDesktop) {
      const result = await window.mousikiDesktop.wallpaper();
      if (result?.image) return { ...(await analyse(result.image)), source: 'system' };
      return result?.color ? { seed: result.color, image: '', source: 'system' } : null;
    }
    if (window.Capacitor?.getPlatform?.() === 'android') {
      const { color } = await window.capacitorExports.registerPlugin('SystemColors').get();
      return { seed: color, image: '', source: 'system' };
    }
  } catch (e) {
    console.warn('Wallpaper colors unavailable', e);
  }
  return null;
}

/** Follow wallpaper changes while the system option is selected. */
export async function refreshWallpaper() {
  if (look.theme !== 'wallpaper' || look.wallpaper?.source !== 'system') return;
  const next = await systemWallpaper();
  if (next && look.theme === 'wallpaper' && (next.seed !== look.wallpaper.seed || next.image !== look.wallpaper.image)) applyLook({ wallpaper: next });
}

applyLook();
window.addEventListener('focus', refreshWallpaper);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshWallpaper(); });
refreshWallpaper();
