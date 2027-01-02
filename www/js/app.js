import * as db from './db.js';
import { COUNTRIES } from './countries.js';
import { isLossless, losslessName, qualityText, readQuality, probe } from './quality.js';
import * as sources from './sources.js';
import { Player, BANDS } from './player.js';
import { readTags } from './tags.js';
import { formatTime, formatMinutes, clampMinutes, nameFromFile } from './util.js';
import { initKeys } from './nav.js';
import { initScreen } from './screen.js';
import { initDesktop } from './desktop.js';
import { canScan, scanDevice, deviceArt, selfTest } from './device.js';
import { VERSION } from './version.js';
import { initSwipe, setSwipeMode, swipeMode } from './swipe.js';
import { THEMES, look, applyLook, useImage, systemWallpaper } from './theme.js';

const $ = (s) => document.querySelector(s);
const view = $('#view'), mini = $('#mini'), now = $('#now'), dialog = $('#dialog');
const player = new Player();
const state = { tab: 'library', library: [], favorites: [], playlists: [], online: true, filter: '', sort: 'title', autoScan: true, scanning: false, denied: false, limit: 200,
  scanned: [], chosen: new Set(), selected: new Set(), scanFilter: '', scanShow: 'all', playlist: null, plView: 'list', onlyLossless: false, preferLossless: false, hiddenRadio: [], radio: { name: '', tag: '', country: '', rows: null }, discover: { q: '', items: null } };

// ---- DOM helpers (text is always set as text, never as HTML: station names are untrusted) ----
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && !k.startsWith('aria')) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
const PATHS = {
  miniplayer: 'M4 5h16v14H4zM12.500 12.500H17V16h-4.500z',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6',
  scanned: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M7 12h10',
  library: 'M4 5v14M9 5v14M14 6l5 13', radio: 'M4 9h16v11H4zM7 9l10-5M15 14.5h.01M8 13v3', discover: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.500l-2 5-5 2 2-5z',
  heart: 'M12 20s-8-4.800-8-10.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 8 2.500C20 15.200 12 20 12 20z', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  play: 'M8 5l11 7-11 7z', pause: 'M8 5h2v14H8zM14 5h2v14h-2z', next: 'M6 6l9 6-9 6zM18 6v12', prev: 'M18 6l-9 6 9 6zM6 6v12',
  shuffle: 'M3 7h3c5 0 7 10 12 10h3M3 17h3c2 0 3.500-1.500 4.500-3M14 9c1-1.200 2.500-2 4-2h3M18 4l3 3-3 3M18 14l3 3-3 3', repeat: 'M5 11V9a3 3 0 0 1 3-3h11M16 3l3 3-3 3M19 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3',
  more: 'M5 12h.01M12 12h.01M19 12h.01', down: 'M6 9l6 6 6-6', back: 'M15 6l-6 6 6 6', plus: 'M12 5v14M5 12h14', note: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  lyrics: 'M4 6h16M4 12h11M4 18h13', queue: 'M4 6h12M4 12h12M4 18h7M18 14v7M14.500 17.500h7', volume: 'M5 9v6h3l5 4V5L8 9zM17 9a4 4 0 0 1 0 6', moon: 'M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z',
  rows: 'M9 6h11M9 12h11M9 18h11M4.500 6h.01M4.500 12h.01M4.500 18h.01', tiles: 'M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `i ${name}`);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}
const iconBtn = (name, label, onclick, cls = '') => h('button', { type: 'button', className: `icon ${cls}`, 'aria-label': label, title: label, onclick }, icon(name));
const button = (label, onclick, cls = '', ico) => h('button', { type: 'button', className: `btn ${cls}`, onclick }, ico && icon(ico), label);
function artBox(src, cls = '') {
  const box = h('span', { className: `art ${cls}` });
  if (!src) box.append(icon('note'));
  else box.append(h('img', { src, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: () => box.replaceChildren(icon('note')) }));
  return box;
}
const metaBox = (title, sub) => h('span', { className: 'meta' }, h('span', { className: 'title' }, title), h('span', { className: 'sub' }, sub || ''));

let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

// ---- Dialogs (window.prompt does not exist in desktop shells) ----
// Tapping the dimmed area outside a dialog closes it.
{
  let down = false;
  dialog.addEventListener('pointerdown', (e) => { down = e.target === dialog && !insideBox(e); });
  dialog.addEventListener('click', (e) => { if (down && e.target === dialog && !insideBox(e)) dialog.close(); down = false; });
  function insideBox(e) {
    const r = dialog.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  }
}
function sheet(title, ...content) {
  dialog.replaceChildren(h('h2', {}, title), h('div', { className: 'stack' }, ...content, button('Close', () => dialog.close())));
  if (!dialog.open) dialog.showModal();
}
function ask(title, placeholder, done, type = 'text') {
  const input = h('input', { className: 'field', placeholder, type, 'aria-label': title, maxLength: 500 });
  const submit = () => { const v = input.value.trim(); if (v) { dialog.close(); done(v); } };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } }); // no keypress left over for the button focus returns to
  sheet(title, input, button('Save', submit, 'primary'));
  input.focus();
}

// ---- Favorites and playlists ----
const isFav = (t) => state.favorites.some((f) => f.id === t.id);
const slim = (t) => (t.type === 'local' ? { id: t.id, type: 'local' } : t);
// A favorite or playlist entry stays playable even if its song is taken out of the library.
const resolve = (t) => (t.type === 'local' ? state.library.find((l) => l.id === t.id) || state.scanned.find((l) => l.id === t.id) : t);
async function toggleFav(t) {
  state.favorites = isFav(t) ? state.favorites.filter((f) => f.id !== t.id) : [...state.favorites, slim(t)];
  await db.set('favorites', state.favorites);
  render();
  renderMini();
  if (!now.hidden) renderNow();
}
const savePlaylists = () => db.set('playlists', state.playlists);

function trackMenu(t, extra = []) {
  sheet(t.title,
    button('Play next', () => { dialog.close(); queueUp(t); }, '', 'queue'),
    button(isFav(t) ? 'Remove from favorites' : 'Add to favorites', () => { dialog.close(); toggleFav(t); }, '', 'heart'),
    button('Add to playlist', () => sheet('Add to playlist',
      ...state.playlists.map((p) => button(p.name, async () => {
        const had = p.tracks.some((x) => x.id === t.id);
        if (!had) p.tracks.push(slim(t));
        await savePlaylists(); dialog.close(); toast(had ? `Already in ${p.name}` : `Added to ${p.name}`); render();
      })),
      button('New playlist', () => ask('New playlist', 'Name', async (name) => {
        state.playlists.push({ id: String(Date.now()), name, tracks: [slim(t)] });
        await savePlaylists(); toast(`Added to ${name}`); render();
      }), 'primary', 'plus')), '', 'plus'),
    t.path && button('Show file location', () => showLocation(t), '', 'library'),
    ...extra);
}

function showLocation(t) {
  const desktop = window.mousikiDesktop;
  sheet('File location',
    h('p', { className: 'path' }, t.path),
    desktop?.showFile && button('Show in folder', async () => { if (!(await desktop.showFile(t.device ? t.id.replace('local:device:', '') : t.path))) toast('That file is no longer there'); }, 'primary'),
    button('Copy path', () => navigator.clipboard.writeText(t.path).then(() => toast('Path copied'), () => toast('Could not copy the path'))));
}

function queueUp(t) {
  const n = player.enqueue(t);
  toast(n === 0 ? `Playing ${t.title}` : n === 1 ? 'Playing next' : `Added to queue, ${n} songs ahead`);
  if (!now.hidden && panel === 'queue') renderNow();
}

// Swipe a song sideways to put it next in the queue. Touch and pen only; a mouse keeps its normal clicks.
function rowSwipe(li, t) {
  let s = null;
  const reset = () => { li.style.setProperty('--dx', '0px'); li.style.setProperty('--p', '0'); li.classList.remove('dragging', 'armed'); s = null; };
  li.addEventListener('pointerdown', (e) => { s = e.pointerType === 'mouse' || e.target.closest('.icon') ? null : { x: e.clientX, y: e.clientY, on: false }; });
  li.addEventListener('pointermove', (e) => {
    if (!s) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!s.on) {
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      s.on = true;
      li.classList.add('dragging');
      try { li.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    }
    const shift = Math.max(-120, Math.min(120, dx));
    li.style.setProperty('--dx', `${shift}px`);
    li.style.setProperty('--p', String(Math.max(0, Math.min(1, (Math.abs(shift) - 30) / 60))));
    li.classList.toggle('left', shift < 0);
    li.classList.toggle('armed', Math.abs(shift) >= 90);
  });
  li.addEventListener('pointerup', () => {
    if (!s?.on) { s = null; return; }
    const done = li.classList.contains('armed');
    const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
    li.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => li.removeEventListener('click', stop, true), 80);
    reset();
    if (done) { navigator.vibrate?.(15); queueUp(t); }
  });
  li.addEventListener('pointercancel', reset);
}

// Songs found on the device get their cover art when their row comes into view.
async function giveArt(t, show) {
  if (t.art) return;
  const src = await deviceArt(t);
  if (!src) return;
  t.art = src;
  show(src);
}
const artWatcher = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    artWatcher.unobserve(e.target);
    const li = e.target;
    giveArt(li._track, (src) => li.querySelector('.art')?.replaceChildren(h('img', { src, alt: '' })));
  }
}, { rootMargin: '300px' }) : null;

function trackList(tracks, menuExtra) {
  const cur = player.current?.id;
  const rows = tracks.map((t, i) => { const li = h('li', { className: t.id === cur ? 'active' : '', 'data-id': t.id },
    h('span', { className: 'swipe-hint', 'aria-hidden': 'true' }, icon('queue'), h('b', {}, 'Play next'), icon('queue')),
    h('button', { type: 'button', className: 'item', onclick: () => {
      // The song already playing opens the player; it is not restarted. The current song when paused (for example the one
      // you left off with, after reopening the app) simply plays again from where it was.
      if (t.id === player.current?.id) { player.playing ? openNow() : player.play(); return; }
      player.setQueue(tracks, i); if (t.type === 'radio') sources.countRadioClick(t.id);
    } },
      artBox(t.art), metaBox(t.title, [t.artist || 'Unknown artist', losslessName(t)].filter(Boolean).join(' · ')), h('span', { className: 'strings', 'aria-hidden': 'true' }, h('b'), h('b'), h('b'))),
    iconBtn('more', `Options for ${t.title}`, () => trackMenu(t, menuExtra?.(t) || [])));
    rowSwipe(li, t);
    if (t.device && !t.art) { li._track = t; artWatcher?.observe(li); }
    return li; });
  return h('ul', { className: 'list' }, rows);
}

const empty = (title, text, ...actions) => h('div', { className: 'empty glass' }, h('img', { src: 'icons/logo.png', alt: '' }), h('h2', {}, title), h('p', {}, text), h('div', { className: 'row-actions', style: 'justify-content:center' }, ...actions));

// ---- Import ----
async function thumbnail(picture) {
  try {
    const bmp = await createImageBitmap(new Blob([picture.data], { type: picture.type }));
    const size = Math.min(400, bmp.width, bmp.height);
    const canvas = h('canvas', { width: size, height: size });
    const side = Math.min(bmp.width, bmp.height);
    canvas.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch { return ''; }
}

let importing = false;
async function importFiles(fileList) {
  if (importing) return toast('An import is already running');
  const files = [...fileList].filter((f) => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|flac|ogg|opus|wav|aif|aiff)$/i.test(f.name));
  if (!files.length) return toast('No audio files found');
  importing = true;
  navigator.storage?.persist?.().catch(() => {}); // ask the system not to evict the library
  const probe = new Audio();
  const have = new Set(state.library.map((t) => t.id));
  let added = 0, skipped = 0, unsupported = 0;
  try {
    for (const [n, file] of files.entries()) {
      const id = `local:${file.name}:${file.size}`;
      if (have.has(id)) { skipped++; continue; }
      // AIFF and ALAC are converted when played, so the browser engine's opinion of them does not count.
      if (window.Capacitor?.getPlatform?.() !== 'android' && file.type && !/^audio\/(x-)?(aiff|mp4|m4a)$/.test(file.type) && !probe.canPlayType(file.type)) { unsupported++; continue; }
      if (n % 5 === 0) toast(`Importing ${n + 1} of ${files.length}`);
      const tags = await readTags(file);
      const fallback = nameFromFile(file.name);
      const track = { id, type: 'local', title: tags.title || fallback.title, artist: tags.artist || fallback.artist, album: tags.album || '',
        art: tags.picture ? await thumbnail(tags.picture) : '', added: Date.now() + n };
      const from = window.mousikiDesktop?.pathFor?.(file);
      if (from) track.path = from;
      const quality = await readQuality(file); // sample rate and bit depth of FLAC and WAV files
      if (quality) { track.quality = quality; if (quality.codec === 'ALAC') track.format = 'alac'; }
      await player.prepareNativeTrack(track, file);
      await db.addTrack(track, file);
      have.add(id);
      state.library.push(track);
      added++;
    }
    toast([`Added ${added}`, skipped && `${skipped} already there`, unsupported && `${unsupported} unsupported`].filter(Boolean).join(' · '));
  } catch (e) {
    console.error(e);
    toast(e?.name === 'QuotaExceededError' ? `Storage is full. Added ${added} before stopping.` : `Import stopped after ${added} files`);
  } finally {
    importing = false;
    render();
  }
}
const pickFiles = () => $('#files').click();

// ---- Music already on the device ----
// A scan only fills the Scanned section. A scanned song is in the library once you add it.
function applyScan(found) {
  const imported = state.library.filter((t) => !t.device);
  const copies = new Set(imported.map((t) => t.id));
  const before = state.scanned;
  state.scanned = found.filter((t) => !copies.has(`local:${t.file}`));
  const ids = new Set(state.scanned.map((t) => t.id));
  for (const t of before) if (!ids.has(t.id)) player.forget(t.id); // the file is gone
  for (const id of state.selected) if (!ids.has(id)) state.selected.delete(id);
  refreshLibrary();
}
function refreshLibrary() {
  state.library = [...state.library.filter((t) => !t.device), ...state.scanned.filter((t) => state.chosen.has(t.id))];
}
async function setInLibrary(ids, on) {
  for (const id of ids) { if (on) state.chosen.add(id); else state.chosen.delete(id); }
  refreshLibrary();
  await db.set('chosen', [...state.chosen]);
}

let lastScan = 0;
async function scan({ ask = false, announce = false, choose = false } = {}) {
  if (!canScan() || state.scanning) return;
  state.scanning = true;
  lastScan = Date.now();
  const typing = () => document.activeElement?.id === 'search';
  const showsSongs = () => (state.tab === 'library' || state.tab === 'scanned') && !typing();
  if (showsSongs()) render();
  try {
    const found = await scanDevice({ ask, thumbnail, choose });
    state.denied = false;
    applyScan(found);
    await db.set('deviceTracks', found);
    if (announce) toast(found.length ? `Found ${found.length} songs. Pick the ones you want in Scanned.` : 'No songs found on this device');
  } catch (e) {
    state.denied = e?.code === 'DENIED';
    if (state.denied) applyScan([]);
    if (announce) toast(state.denied ? 'Allow music access in your phone’s app settings' : e?.message || 'The scan did not finish');
  } finally {
    state.scanning = false;
    if (showsSongs() || state.tab === 'settings') render();
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.autoScan && Date.now() - lastScan > (window.mousikiDesktop ? 30 * 60000 : 15000)) scan();
});

// ---- Views ----
const SORTS = {
  title: ['Title', (a, b) => a.title.localeCompare(b.title)],
  artist: ['Artist', (a, b) => (a.artist || '').localeCompare(b.artist || '') || a.title.localeCompare(b.title)],
  album: ['Album', (a, b) => (a.album || '').localeCompare(b.album || '') || a.title.localeCompare(b.title)],
  recent: ['Recent', (a, b) => (b.added || 0) - (a.added || 0)],
};

function removeButton(t) {
  return [button(t.device ? 'Remove from library' : 'Delete from library', async () => {
    dialog.close();
    if (t.device) await setInLibrary([t.id], false); // the file itself is never touched
    else {
      player.removeNativeTrack(t); await db.removeTrack(t.id);
      state.library = state.library.filter((x) => x.id !== t.id);
      player.forget(t.id);
    }
    render();
  })];
}

// The last two folder names are enough to tell songs apart in the list; the whole path is in the song's menu.
const folderOf = (t) => (t.path ? t.path.split(/[\\/]/).slice(0, -1).filter(Boolean).slice(-2).join(' › ') : '');
let lastPicked = null; // for Shift+click ranges

function scannedView() {
  const desktop = !!window.mousikiDesktop?.scanMusic;
  const head = h('div', { className: 'head' }, h('div', {}, h('h1', {}, 'Scanned songs'), h('p', { className: 'count', id: 'scan-count' })),
    button(state.scanning ? 'Scanning…' : 'Scan now', () => scan({ ask: true, announce: true }), '', 'discover'));
  const count = () => { head.querySelector('#scan-count').textContent = state.scanning ? 'Scanning…' : `${state.scanned.length} found · ${state.scanned.filter((t) => state.chosen.has(t.id)).length} in your library`; };
  count();
  if (!state.scanned.length) {
    return [head, h('div', { className: 'welcome' }, empty(state.scanning ? 'Scanning' : 'Nothing scanned yet',
      state.scanning ? 'Looking for music…' : desktop ? 'Scan this PC to list every song on it.' : 'Scan this device to list every song on it.',
      button('Scan now', () => scan({ ask: true, announce: true }), 'primary', 'discover')))];
  }
  const actions = h('div', { className: 'row-actions pick-actions' });
  const results = h('div');
  const matching = () => {
    const q = state.scanFilter.toLowerCase();
    return [...state.scanned].sort(SORTS[state.sort][1]).filter((t) => (state.scanShow === 'all' || (state.scanShow === 'in') === state.chosen.has(t.id))
      && (!q || `${t.title} ${t.artist} ${t.album} ${t.path || ''}`.toLowerCase().includes(q)));
  };
  const drawActions = (rows) => {
    // Only what is on screen or matched by the search is acted on, never songs you cannot see listed.
    const picked = rows.filter((t) => state.selected.has(t.id));
    const toAdd = picked.filter((t) => !state.chosen.has(t.id)).map((t) => t.id);
    const toRemove = picked.filter((t) => state.chosen.has(t.id)).map((t) => t.id);
    const change = async (ids, on) => {
      state.selected.clear();
      await setInLibrary(ids, on);
      toast(`${on ? 'Added' : 'Removed'} ${ids.length} ${ids.length === 1 ? 'song' : 'songs'}`);
      render();
    };
    const all = button(`Select all (${rows.length})`, () => { for (const t of rows) state.selected.add(t.id); draw(); });
    const none = button('Clear selection', () => { state.selected.clear(); draw(); });
    const add = button(`Add to library (${toAdd.length})`, () => change(toAdd, true), 'primary', 'plus');
    const remove = button(`Remove from library (${toRemove.length})`, () => change(toRemove, false));
    all.disabled = !rows.length || picked.length === rows.length;
    none.disabled = !picked.length;
    add.disabled = !toAdd.length;
    remove.disabled = !toRemove.length;
    actions.replaceChildren(all, none, add, remove);
  };
  const row = (t, rows, i) => {
    const box = h('input', { type: 'checkbox', className: 'pick', checked: state.selected.has(t.id), 'aria-label': `Select ${t.title}` });
    const choose = (e, on) => {
      const from = e.shiftKey ? rows.findIndex((x) => x.id === lastPicked) : -1;
      for (const x of from < 0 ? [t] : rows.slice(Math.min(from, i), Math.max(from, i) + 1)) {
        if (on) state.selected.add(x.id); else state.selected.delete(x.id);
        const other = results.querySelector(`li[data-id="${CSS.escape(x.id)}"] .pick`);
        if (other) other.checked = on;
      }
      lastPicked = t.id;
      drawActions(rows);
    };
    box.addEventListener('click', (e) => choose(e, box.checked));
    const li = h('li', { className: t.id === player.current?.id ? 'active' : '', 'data-id': t.id }, box,
      h('button', { type: 'button', className: 'item', onclick: (e) => choose(e, !state.selected.has(t.id)) }, artBox(t.art),
        metaBox(t.title, [t.artist || 'Unknown artist', folderOf(t)].filter(Boolean).join(' · '))),
      state.chosen.has(t.id) && h('span', { className: 'tag' }, 'In library'),
      iconBtn('play', `Play ${t.title}`, () => player.setQueue(rows, i)),
      iconBtn('more', `Options for ${t.title}`, () => trackMenu(t, [button(state.chosen.has(t.id) ? 'Remove from library' : 'Add to library',
        async () => { dialog.close(); await setInLibrary([t.id], !state.chosen.has(t.id)); render(); })])));
    if (!t.art) { li._track = t; artWatcher?.observe(li); }
    return li;
  };
  const draw = () => {
    const rows = matching();
    const shown = rows.slice(0, state.limit);
    results.replaceChildren(shown.length ? h('ul', { className: 'list scanned' }, shown.map((t, i) => row(t, rows, i))) : h('p', { className: 'muted' }, 'No matches'));
    if (rows.length > state.limit) results.append(button('Show more', () => { state.limit += 200; draw(); }));
    drawActions(rows);
    count();
  };
  draw();
  return [head,
    h('div', { className: 'search' }, h('input', { className: 'field', id: 'search', type: 'search', placeholder: 'Search by name or folder', 'aria-label': 'Search scanned songs', value: state.scanFilter,
      oninput: (e) => { state.scanFilter = e.target.value; state.limit = 200; draw(); } })),
    h('div', { className: 'chips', role: 'group', 'aria-label': 'Show' }, [['all', 'All'], ['out', 'Not in library'], ['in', 'In library']].map(([key, label]) =>
      h('button', { type: 'button', className: 'chip', 'aria-pressed': String(state.scanShow === key), onclick: () => { state.scanShow = key; state.limit = 200; render(); } }, label))),
    h('div', { className: 'chips', role: 'group', 'aria-label': 'Sort by' }, Object.entries(SORTS).map(([key, [label]]) =>
      h('button', { type: 'button', className: 'chip', 'aria-pressed': String(state.sort === key), onclick: () => { state.sort = key; db.set('sort', key); render(); } }, label))),
    actions, results];
}

function libraryView() {
  const sorted = [...state.library].sort(SORTS[state.sort][1]);
  const lossless = sorted.filter(isLossless).length;
  if (!lossless) state.onlyLossless = false;
  const results = h('div');
  const draw = () => {
    const q = state.filter.toLowerCase();
    const rows = sorted.filter((t) => (!state.onlyLossless || isLossless(t)) && (!q || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)));
    results.replaceChildren(rows.length ? trackList(rows.slice(0, state.limit), removeButton) : h('p', { className: 'muted' }, 'No matches'));
    if (rows.length > state.limit) results.append(button('Show more', () => { state.limit += 200; draw(); }));
  };
  const desktop = !!window.mousikiDesktop?.chooseMusicFolders;
  const scanButton = (cls) => button(state.scanning ? 'Scanning…' : desktop ? 'Add folders' : 'Scan device',
    () => scan({ ask: true, choose: desktop, announce: true }), cls, 'discover');
  if (!sorted.length && state.scanned.length) {
    return [h('h1', {}, 'Your music'), h('div', { className: 'welcome' }, empty('Pick your songs',
      `${state.scanned.length} scanned ${state.scanned.length === 1 ? 'song is' : 'songs are'} waiting. Choose which ones go in your library.`,
      button('Choose songs', () => go('scanned'), 'primary', 'scanned'), button('Add music', pickFiles, '', 'plus'), button('Try radio', () => go('radio'), '', 'radio')))];
  }
  if (!sorted.length) {
    const text = state.scanning ? desktop ? 'Looking for music in your folders…' : 'Looking for music on this device…'
      : state.denied ? 'Allow music access to list the songs on this device.'
      : canScan() ? desktop ? 'Choose folders to scan for music on this PC.' : 'No songs found on this device yet.'
        : 'Add songs from this device. They stay private and play offline.';
    return [h('h1', {}, 'Your music'), h('div', { className: 'welcome' }, empty(state.scanning ? 'Scanning' : 'Nothing here yet', text,
      canScan() && scanButton('primary'), button('Add music', pickFiles, canScan() ? '' : 'primary', 'plus'), button('Try radio', () => go('radio'), '', 'radio')))];
  }
  draw();
  const canFolder = 'webkitdirectory' in $('#folder') && !/Android|iPhone|iPad/i.test(navigator.userAgent);
  return [h('div', { className: 'head' }, h('div', {}, h('h1', {}, 'Your music'),
      h('p', { className: 'count' }, state.scanning ? 'Scanning…' : `${sorted.length} ${sorted.length === 1 ? 'song' : 'songs'}`)),
      h('button', { type: 'button', className: 'icon play big', 'aria-label': 'Shuffle all', title: 'Shuffle all',
        onclick: () => { player.setShuffle(true); player.setQueue(sorted, Math.floor(Math.random() * sorted.length)); } }, icon('shuffle'))),
    h('div', { className: 'search' }, h('input', { className: 'field', id: 'search', type: 'search', placeholder: 'Search', 'aria-label': 'Search your music', value: state.filter,
      oninput: (e) => { state.filter = e.target.value; state.limit = 200; draw(); } }),
      iconBtn('plus', 'Add music files', pickFiles, 'boxed'), canFolder && iconBtn('library', 'Add a folder', () => $('#folder').click(), 'boxed')),
    // Only offered when the library has lossless files.
    lossless > 0 && h('div', { className: 'chips', role: 'group', 'aria-label': 'Filter' },
      h('button', { type: 'button', className: 'chip', 'aria-pressed': String(state.onlyLossless), title: 'Show only FLAC, WAV and other lossless files',
        onclick: () => { state.onlyLossless = !state.onlyLossless; db.set('onlyLossless', state.onlyLossless); state.limit = 200; render(); } }, `Lossless · ${lossless}`)),
    h('div', { className: 'chips', role: 'group', 'aria-label': 'Sort by' }, Object.entries(SORTS).map(([key, [label]]) =>
      h('button', { type: 'button', className: 'chip', 'aria-pressed': String(state.sort === key), onclick: () => { state.sort = key; db.set('sort', key); render(); } }, label))),
    results];
}

let radioRun = 0;
async function loadRadio() {
  const run = ++radioRun;
  // Keep the current list on screen while a new search loads, so typing is not interrupted.
  if (!Array.isArray(state.radio.rows)) { state.radio.rows = 'loading'; render(); }
  try {
    const rows = await sources.searchRadio(state.radio);
    if (run === radioRun) state.radio.rows = rows;
  } catch {
    if (run === radioRun) state.radio.rows = 'error';
  }
  if (run !== radioRun || state.tab !== 'radio') return;
  // Only the results are redrawn. The search box is never rebuilt, so typing is not disturbed.
  const box = $('#radio-results');
  if (box) box.replaceChildren(radioBody()); else render();
}

let radioTimer = 0;
let composing = false; // Korean, Japanese and Chinese keyboards build a letter over several key presses
function searchRadioSoon(value) {
  clearTimeout(radioTimer);
  if (composing) return;
  radioTimer = setTimeout(() => {
    const name = value.trim();
    if (name === state.radio.name && Array.isArray(state.radio.rows)) return;
    state.radio.name = name;
    loadRadio();
  }, 600);
}

function radioBody() {
  const r = state.radio;
  const shown = Array.isArray(r.rows) ? r.rows.filter((x) => !state.hiddenRadio.includes(x.id)) : [];
  const hideStation = (t) => [button('Hide this station', async () => {
    state.hiddenRadio.push(t.id); await db.set('hiddenRadio', state.hiddenRadio); dialog.close(); toast('Station hidden. Bring it back in Settings.'); render();
  })];
  return r.rows === 'error' ? empty('Radio is unreachable', 'Check your connection, then try again.', button('Retry', loadRadio, 'primary'))
    : !Array.isArray(r.rows) ? h('p', { className: 'muted' }, 'Loading stations…')
    : shown.length ? trackList(shown, hideStation) : h('p', { className: 'muted' }, r.rows.length ? 'All of these stations are hidden' : 'No stations match');
}

function radioView() {
  const r = state.radio;
  if (r.rows === null) queueMicrotask(loadRadio);
  const region = (() => { try { return new Intl.Locale(navigator.language).maximize().region; } catch { return ''; } })();
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const known = COUNTRIES.filter((c) => { try { return names.of(c) !== c; } catch { return false; } });
  const countries = [...new Set([region, ...known.sort((a, b) => names.of(a).localeCompare(names.of(b)))].filter(Boolean))];
  const input = h('input', { className: 'field', id: 'search', type: 'search', placeholder: 'Station name', 'aria-label': 'Search stations', value: r.name,
    oninput: (e) => searchRadioSoon(e.target.value),
    oncompositionstart: () => { composing = true; clearTimeout(radioTimer); },
    oncompositionend: (e) => { composing = false; searchRadioSoon(e.target.value); },
    onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { clearTimeout(radioTimer); r.name = e.target.value.trim(); loadRadio(); } } });
  const body = h('div', { id: 'radio-results' }, radioBody());
  return [h('div', { className: 'head' }, h('h1', {}, 'Radio'), iconBtn('plus', 'Add a stream address', () => ask('Stream address', 'https://…', (url) => {
      if (!/^https:\/\//i.test(url)) return toast('The address must start with https://');
      const station = { id: `url:${url}`, type: 'radio', title: new URL(url).hostname, artist: 'Custom stream', url, art: '' };
      player.setQueue([station]);
      if (!isFav(station)) toggleFav(station);
    }, 'url'))),
    h('div', { className: 'search' }, input,
      h('select', { 'aria-label': 'Country', onchange: (e) => { r.country = e.target.value; render(); loadRadio(); } },
        h('option', { value: '' }, 'World'), countries.map((c) => h('option', { value: c, selected: c === r.country }, names.of(c))))),
    h('div', { className: 'chips' }, ['', 'pop', 'rock', 'jazz', 'classical', 'lofi', 'news', 'bollywood', 'electronic'].map((tag) =>
      h('button', { type: 'button', className: 'chip', 'aria-pressed': String(r.tag === tag), onclick: () => { r.tag = tag; render(); loadRadio(); } }, (tag || 'popular').replace(/^./, (c) => c.toUpperCase())))),
    body];
}

let discoverRun = 0;
async function loadDiscover() {
  const run = ++discoverRun;
  Object.assign(state.discover, { items: 'loading', album: null });
  render();
  try {
    const items = await sources.searchArchive(state.discover.q);
    if (run === discoverRun) state.discover.items = items;
  } catch {
    if (run === discoverRun) state.discover.items = 'error';
  }
  if (state.tab === 'discover') render();
}
async function openAlbum(item) {
  const album = { item, tracks: 'loading' };
  state.discover.album = album;
  render();
  try { album.tracks = await sources.archiveTracks(item, { lossless: state.preferLossless }); }
  catch { album.tracks = 'error'; }
  if (state.tab === 'discover' && state.discover.album === album) render();
}

function discoverView() {
  const d = state.discover;
  if (d.items === null) queueMicrotask(loadDiscover);
  if (d.album) {
    const { item, tracks } = d.album;
    return [h('div', { className: 'row-actions' }, iconBtn('back', 'Back', () => { d.album = null; render(); })),
      h('h1', {}, item.title), h('p', { className: 'muted' }, item.artist),
      tracks === 'loading' ? h('p', { className: 'muted' }, 'Loading tracks…')
        : tracks === 'error' ? empty('Could not load', 'Check your connection, then try again.', button('Retry', () => openAlbum(item), 'primary'))
        : tracks.length ? trackList(tracks) : h('p', { className: 'muted' }, 'No playable tracks')];
  }
  return [h('h1', {}, 'Discover'),
    h('div', { className: 'search' }, h('input', { className: 'field', id: 'search', type: 'search', placeholder: 'Free albums and live shows', 'aria-label': 'Search the Internet Archive', value: d.q,
      onkeydown: (e) => { if (e.key === 'Enter') { d.q = e.target.value; loadDiscover(); } } })),
    d.items === 'error' ? empty('Archive is unreachable', 'Check your connection, then try again.', button('Retry', loadDiscover, 'primary'))
      : !Array.isArray(d.items) ? h('p', { className: 'muted' }, 'Loading…')
      : !d.items.length ? h('p', { className: 'muted' }, 'No matches')
      : h('div', { className: 'grid' }, d.items.map((i) => h('button', { type: 'button', className: 'card', onclick: () => openAlbum(i) }, artBox(i.art), metaBox(i.title, i.artist))))];
}

function playlistView(p) {
  const tracks = p.tracks.map(resolve).filter(Boolean);
  const missing = p.tracks.length - tracks.length;
  return [h('div', { className: 'head' }, iconBtn('back', 'Back to playlists', () => { state.playlist = null; render(); }),
      iconBtn('more', `Options for ${p.name}`, () => sheet(p.name,
        button('Rename', () => ask('Rename playlist', p.name, async (n) => { p.name = n; await savePlaylists(); render(); })),
        button('Delete playlist', () => sheet(`Delete “${p.name}”?`, button('Delete', async () => {
          state.playlists = state.playlists.filter((x) => x !== p); state.playlist = null; await savePlaylists(); dialog.close(); render();
        }, 'primary')))))),
    h('h1', {}, p.name),
    h('p', { className: 'count' }, `${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}${missing ? `, ${missing} not on this device` : ''}`),
    tracks.length ? h('div', { className: 'row-actions' },
      button('Play', () => { player.setShuffle(false); player.setQueue(tracks); }, 'primary', 'play'),
      button('Shuffle', () => { player.setShuffle(true); player.setQueue(tracks, Math.floor(Math.random() * tracks.length)); }, '', 'shuffle')) : null,
    tracks.length ? trackList(tracks, (t) => [button('Remove from this playlist', async () => {
      p.tracks = p.tracks.filter((x) => x.id !== t.id); await savePlaylists(); dialog.close(); render();
    })]) : empty('This playlist is empty', 'Open the ⋯ menu on any song and choose Add to playlist.')];
}

const songs = (n) => `${n} ${n === 1 ? 'song' : 'songs'}`;
const playPlaylist = (p) => { const t = p.tracks.map(resolve).filter(Boolean); t.length ? player.setQueue(t) : toast('This playlist is empty'); };
const openPlaylist = (p) => { state.playlist = p.id; render(); view.scrollTop = 0; };
/** The first song of the playlist that has cover art stands in as its cover. */
const coverOf = (p) => p.tracks.map(resolve).find((t) => t?.art)?.art || '';

function playlistRows(grid) {
  if (grid) {
    return h('div', { className: 'grid playlists' }, state.playlists.map((p) => h('div', { className: 'card pl' },
      h('button', { type: 'button', className: 'open', 'aria-label': `Open ${p.name}`, onclick: () => openPlaylist(p) }, artBox(coverOf(p)), metaBox(p.name, songs(p.tracks.length))),
      iconBtn('play', `Play ${p.name}`, () => playPlaylist(p), 'play'))));
  }
  return h('ul', { className: 'list playlists' }, state.playlists.map((p) => h('li', {},
    h('button', { type: 'button', className: 'item', 'aria-label': `Open ${p.name}`, onclick: () => openPlaylist(p) },
      artBox(coverOf(p)), metaBox(p.name, songs(p.tracks.length)), icon('back')),
    iconBtn('play', `Play ${p.name}`, () => playPlaylist(p)))));
}

function viewSwitch() {
  const pick = (mode, label) => h('button', { type: 'button', className: 'icon', 'aria-label': label, title: label, 'aria-pressed': String(state.plView === mode),
    onclick: () => { if (state.plView === mode) return; state.plView = mode; db.set('plView', mode).catch(() => {}); render(); } }, icon(mode === 'grid' ? 'tiles' : 'rows'));
  return h('div', { className: 'seg', role: 'group', 'aria-label': 'Show playlists as' }, pick('list', 'List'), pick('grid', 'Grid'));
}

function favoritesView() {
  const open = state.playlists.find((p) => p.id === state.playlist);
  if (open) return playlistView(open);
  const favs = state.favorites.map(resolve).filter(Boolean);
  const has = state.playlists.length > 0;
  // With playlists to show, an empty favorites list is one quiet line, not a big card.
  const favorites = favs.length ? trackList(favs)
    : has ? h('p', { className: 'muted note' }, 'No favorites yet. Tap the heart on a song to keep it here.')
    : empty('No favorites yet', 'Tap the heart on anything you want to keep close.');
  return [h('div', { className: 'head' }, h('h1', {}, 'Favorites'), has ? viewSwitch() : null),
    favorites,
    h('div', { className: 'head' }, h('h2', {}, 'Playlists'), iconBtn('plus', 'New playlist', () => ask('New playlist', 'Name', async (name) => {
      state.playlists.push({ id: String(Date.now()), name, tracks: [] }); await savePlaylists(); render();
    }))),
    has ? playlistRows(state.plView === 'grid') : h('p', { className: 'muted' }, 'No playlists yet. Tap + to make one.')];
}

function wallpaperControls() {
  const on = look.theme === 'wallpaper';
  const pick = h('input', { type: 'file', accept: 'image/*', id: 'wallpaper-file', hidden: true, onchange: async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { await useImage(file); render(); } catch { toast('That picture could not be read'); }
  } });
  return h('div', {},
    h('h2', { style: 'margin-top:16px' }, 'Match wallpaper'),
    h('div', { className: 'row-actions' },
      button('Use my wallpaper', async () => {
        const found = await systemWallpaper();
        if (!found) return toast('This device does not share its wallpaper. Choose a picture instead.');
        applyLook({ theme: 'wallpaper', wallpaper: found });
        render();
      }, on && look.wallpaper?.source === 'system' ? 'primary' : ''),
      button('Choose a picture', () => pick.click(), on && look.wallpaper?.source === 'picked' ? 'primary' : '')),
    pick,
    on && look.wallpaper.image && h('label', { className: 'switch' }, 'Show picture behind', h('input', { type: 'checkbox', checked: look.backdrop === 'on',
      onchange: (e) => applyLook({ backdrop: e.target.checked ? 'on' : 'off' }) })));
}

// ---- Sleep timer (used in Settings and from Now Playing) ----
const sleepText = () => (player.sleepAfterTrack ? 'Stops when this song ends'
  : player.sleepAt ? `Stops in ${formatTime(Math.ceil(player.sleepLeft / 1000))}` : 'Off');

function sleepControls() {
  const root = h('div', { className: 'sleep' });
  let chosen = player.sleepAt ? clampMinutes(Math.ceil(player.sleepLeft / 60000)) : 30;
  const status = h('p', { className: 'sleep-status', role: 'timer' }, sleepText());
  const label = h('span', {});
  const slider = h('input', { type: 'range', min: 5, max: 240, step: 5, 'aria-label': 'Sleep timer length' });
  const hours = h('input', { type: 'number', className: 'field', min: 0, max: 12, inputMode: 'numeric', 'aria-label': 'Hours' });
  const mins = h('input', { type: 'number', className: 'field', min: 0, max: 59, inputMode: 'numeric', 'aria-label': 'Minutes' });
  const show = (m, from) => {
    chosen = clampMinutes(m);
    label.textContent = formatMinutes(chosen);
    if (from !== 'slider') slider.value = chosen;
    if (from !== 'fields') { hours.value = Math.floor(chosen / 60); mins.value = chosen % 60; }
  };
  slider.addEventListener('input', () => show(+slider.value, 'slider'));
  for (const f of [hours, mins]) f.addEventListener('input', () => show(Number(hours.value) * 60 + Number(mins.value), 'fields'));
  const start = (m) => {
    if (!m) return toast('Choose a time first');
    player.setSleep(m);
    toast(`Music stops in ${formatMinutes(clampMinutes(m))}`);
  };
  const extend = (m) => {
    if (!player.sleepAt) return show(chosen + m);
    const next = clampMinutes(Math.ceil(player.sleepLeft / 60000) + m);
    player.setSleep(next);
    show(next || 30);
  };
  root.append(status,
    h('div', { className: 'head' }, h('strong', {}, label), h('span', {}, button('−15', () => extend(-15)), ' ', button('+15', () => extend(15)))),
    slider,
    h('div', { className: 'row-actions' }, [30, 60, 120, 180, 240].map((m) => button(formatMinutes(m), () => show(m)))),
    h('div', { className: 'exact' }, h('label', {}, 'Hours', hours), h('label', {}, 'Minutes', mins)),
    h('div', { className: 'row-actions' },
      button('Start timer', () => start(chosen), 'primary'),
      button('End of this song', () => (player.current && player.current.type !== 'radio' ? player.setSleepAfterTrack() : toast('Play a song first (radio has no end)'))),
      button('Turn off', () => player.setSleep(0))));
  show(chosen);
  return root;
}
player.addEventListener('sleep', () => {
  for (const el of document.querySelectorAll('[aria-label="Sleep timer"]')) el.classList.toggle('on', sleepActive());
});
player.addEventListener('sleep', () => document.querySelectorAll('.sleep-status').forEach((el) => { el.textContent = sleepText(); }));

// Gains in dB for 60 Hz, 230 Hz, 910 Hz, 3.6 kHz and 14 kHz.
const EQ_PRESETS = {
  Flat: [0, 0, 0, 0, 0], 'Bass boost': [8, 5, 0, 0, 0], 'Treble boost': [0, 0, 0, 5, 8], Vocal: [-3, 0, 4, 3, 0],
  Rock: [5, 3, -2, 3, 5], Pop: [-2, 2, 4, 2, -2], Jazz: [3, 2, -2, 2, 4], Classical: [4, 2, -1, 2, 3],
  Electronic: [6, 3, 0, 2, 5], 'Hip hop': [7, 5, -1, 2, 3], Acoustic: [4, 2, 1, 3, 3], Loudness: [6, 2, -2, 2, 6],
  'Spoken word': [-4, -1, 4, 4, -2], 'Late night': [-4, -1, 2, 3, -3],
};

const android = () => window.Capacitor?.getPlatform?.() === 'android';
let testText = '';
function playbackTools() {
  const out = h('pre', { className: 'muted', style: 'white-space:pre-wrap;word-break:break-word;font-size:12px' }, testText);
  return h('div', {},
    h('p', { className: 'muted' }, 'Android uses its native player for local songs and radio so playback and the sleep timer continue with the screen locked.'),
    h('div', { className: 'row-actions' },
      button('Test playback', async (e) => {
        const self = e.currentTarget;
        const song = state.library.find((t) => t.device);
        if (!song) { toast('No song from this phone to test'); return; }
        self.disabled = true; testText = '';
        player.pause(); player.stop(); // the phone has one player: stop the current song first
        try { await selfTest(song, (line) => { testText += line + '\n'; out.textContent = testText; }); } finally { self.disabled = false; }
      }),
      button('Copy result', async () => { try { await navigator.clipboard.writeText(`mousikí ${VERSION}\n${testText}`); toast('Copied'); } catch { toast('Could not copy'); } })),
    out);
}

function playbackLog() {
  const rows = player.log;
  if (!rows.length) return h('p', { className: 'muted' }, 'Nothing has gone wrong. If a song ever skips, the reason shows up here. The log clears itself when you close the app.');
  const text = rows.map((r) => `${new Date(r.at).toLocaleTimeString()} | ${r.title} | ${r.kind} | ${r.reason}`).join('\n');
  return h('div', {}, h('p', { className: 'muted', style: 'white-space:pre-wrap;word-break:break-word;font-size:12px' }, text),
    h('div', { className: 'row-actions' },
      button('Copy', async () => { try { await navigator.clipboard.writeText(`mousikí ${VERSION}\n${text}`); toast('Copied'); } catch { toast('Could not copy'); } }, 'primary'),
      button('Clear', () => { player.log.length = 0; render(); })));
}

function settingsView() {
  const eqRows = BANDS.map((f, i) => {
    const out = h('span', {}, `${player.gains[i]} dB`);
    return h('label', { className: 'eq' }, f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`,
      h('input', { type: 'range', min: -12, max: 12, step: 1, value: player.gains[i], oninput: (e) => {
        const gains = player.gains.slice(); gains[i] = +e.target.value; out.textContent = `${gains[i]} dB`; player.setEq(player.eqOn, gains);
      } }), out);
  });
  const section = (title, ...c) => h('section', { className: 'glass' }, h('h2', {}, title), ...c);
  return [h('h1', {}, 'Settings'), h('div', { className: 'settings' },
    section('Theme', h('div', { className: 'themes' }, THEMES.map(([id, name, bg, accent]) => h('button', { type: 'button', className: 'theme', 'aria-pressed': String(look.theme === id),
      onclick: () => { applyLook({ theme: id }); render(); } }, h('span', { className: 'swatch', style: `background:${bg}` }, h('b', { style: `background:${accent}` })), name))),
      wallpaperControls(),
      h('label', { className: 'switch' }, 'Frosted glass', h('input', { type: 'checkbox', checked: look.surface === 'glass', onchange: (e) => applyLook({ surface: e.target.checked ? 'glass' : 'solid' }) }))),
    section('Equalizer', h('label', { className: 'switch' }, 'On (your own files)', h('input', { type: 'checkbox', checked: player.eqOn, onchange: (e) => player.setEq(e.target.checked) })),
      h('div', { className: 'chips', role: 'group', 'aria-label': 'Equalizer presets' }, Object.entries(EQ_PRESETS).map(([name, gains]) =>
        h('button', { type: 'button', className: 'chip', 'aria-pressed': String(gains.every((g, i) => g === player.gains[i])),
          onclick: () => { player.setEq(true, gains); render(); } }, name))),
      ...eqRows, button('Reset', () => { player.setEq(player.eqOn, BANDS.map(() => 0)); render(); })),
    canScan() && section('Music on this device',
      h('label', { className: 'switch' }, 'Scan automatically', h('input', { type: 'checkbox', checked: state.autoScan,
        onchange: (e) => { state.autoScan = e.target.checked; db.set('autoScan', state.autoScan); if (state.autoScan) scan({ ask: true }); } })),
      h('div', { className: 'row-actions' }, button('Scan now', () => scan({ ask: true, announce: true }), 'primary'), button('Choose songs', () => go('scanned'))),
      h('p', { className: 'muted' }, window.mousikiDesktop ? 'Looks through all folders and drives on this PC.' : 'Songs of 30 seconds or longer. Files are played where they are.')),
    section('Radio', state.hiddenRadio.length
      ? h('div', { className: 'row-actions' }, button(`Show ${state.hiddenRadio.length} hidden ${state.hiddenRadio.length === 1 ? 'station' : 'stations'}`, async () => { state.hiddenRadio = []; await db.set('hiddenRadio', []); render(); }))
      : h('p', { className: 'muted' }, 'Hide a station from its ⋯ menu in Radio. Hidden stations are listed here.')),
    section('Sound quality',
      h('label', { className: 'switch' }, 'Prefer lossless in Discover', h('input', { type: 'checkbox', checked: state.preferLossless,
        onchange: (e) => { state.preferLossless = e.target.checked; db.set('preferLossless', state.preferLossless); } })),
      h('p', { className: 'muted' }, 'Uses FLAC files when a free album has them. They sound identical to the recording but are about 5 to 10 times larger than MP3, so they use more data and load slower. Songs on your device play exactly as they are stored.'),
      android() && h('label', { className: 'switch' }, 'Bit-perfect over USB (experimental)', h('input', { type: 'checkbox', checked: player.bitPerfect,
        onchange: async (e) => { await db.set('bitPerfect', e.target.checked); await player.setBitPerfect(e.target.checked); render(); } })),
      android() && h('p', { className: 'muted bit-perfect' }, player.bitPerfectNote || 'For a USB DAC on Android 14 or newer, with lossless songs from your phone. Asks Android to send the audio to the DAC without mixing or volume changes, so the DAC’s own volume is used and the equalizer and sleep fade do nothing. Android decides whether the song qualifies, and the app cannot check what reaches the DAC.')),
    section('Sleep timer', sleepControls()),
    section('Swipe to change songs',
      h('div', { className: 'row-actions', role: 'group', 'aria-label': 'Swipe to change songs' },
        [['off', 'Off'], ['player', 'On the player'], ['anywhere', 'Anywhere']].map(([mode, label]) =>
          h('button', { type: 'button', className: 'chip', 'aria-pressed': String(swipeMode === mode), onclick: () => { setSwipeMode(mode); render(); } }, label))),
      h('p', { className: 'muted' }, 'Swipe left for next, right for previous. On a locked screen, use the system’s next and previous buttons.')),
    section('Privacy', h('label', { className: 'switch' }, 'Look up lyrics and covers online', h('input', { type: 'checkbox', checked: state.online,
      onchange: (e) => { state.online = e.target.checked; db.set('online', state.online); } })),
      h('p', { className: 'muted' }, 'Sends song title and artist to LRCLIB and Apple.')),
    android() ? section('Playback', playbackTools()) : null,
    section('Playback log', playbackLog()),
    section('About', h('p', { className: 'muted' }, `mousikí ${VERSION}. Radio: Radio Browser. Free music: Internet Archive. Lyrics: LRCLIB.`),
      h('p', { className: 'muted' }, 'Keys: Space play/pause · arrows move · Ctrl+←/→ skip · / search · Esc back')))];
}

const VIEWS = { library: ['Library', libraryView], ...(canScan() ? { scanned: ['Scanned', scannedView] } : {}), radio: ['Radio', radioView], discover: ['Discover', discoverView], favorites: ['Favorites', favoritesView], settings: ['Settings', settingsView] };
const ICONS = { favorites: 'heart' };

function renderNav() {
  const hadFocus = $('#nav').contains(document.activeElement); // a TV remote must not lose its place
  $('#nav').replaceChildren(h('div', { className: 'brand' }, h('img', { src: 'icons/logo.png', alt: '' }), 'mousikí'),
    ...Object.entries(VIEWS).map(([key, [label]]) => h('button', { type: 'button', 'aria-current': key === state.tab ? 'page' : 'false', onclick: () => go(key) }, icon(ICONS[key] || key), label)));
  if (hadFocus) $('#nav [aria-current="page"]').focus();
}
function render() {
  const scroll = view.scrollTop;
  const focus = view.contains(document.activeElement) ? { id: document.activeElement.id, index: [...view.querySelectorAll('button,input,select')].indexOf(document.activeElement) } : null;
  view.replaceChildren(h('div', {}, VIEWS[state.tab][1]()));
  view.scrollTop = scroll;
  if (focus) (focus.id ? $(`#${focus.id}`) : view.querySelectorAll('button,input,select')[focus.index])?.focus({ preventScroll: true });
}
function go(tab) {
  state.tab = tab;
  state.playlist = null;
  if (tab === 'discover') state.discover.album = null;
  renderNav();
  view.replaceChildren();
  render();
  view.scrollTop = 0;
}

// ---- Mini player and Now Playing ----
const playButton = (cls = '') => iconBtn(player.playing ? 'pause' : 'play', player.playing ? 'Pause' : 'Play', () => player.toggle(), `play ${cls}`);

// iOS ignores volume set by a page, so no slider is shown there.
const canSetVolume = !/iPhone|iPad/i.test(navigator.userAgent) && window.Capacitor?.getPlatform?.() !== 'ios'
  && !(/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

function repeatButton(after) {
  return h('span', { className: 'repeat' },
    iconBtn('repeat', `Repeat: ${player.repeat}`, () => { player.cycleRepeat(); after(); }, player.repeat !== 'off' ? 'on' : ''),
    player.repeat === 'one' && h('small', { 'aria-hidden': 'true' }, '1'));
}

// The volume slider with its symbol. The mouse wheel over either one changes the volume.
const volumeControl = (cls = '') => h('label', { className: `vol ${cls}`, title: 'Volume: drag, or scroll the mouse wheel',
  onwheel: (e) => { e.preventDefault(); if (e.deltaY) player.setVolume(Math.round((player.volume + (e.deltaY < 0 ? 0.05 : -0.05)) * 100) / 100); } },
  icon('volume'), h('input', { type: 'range', min: 0, max: 100, value: Math.round(player.volume * 100), 'aria-label': 'Volume', oninput: (e) => player.setVolume(e.target.value / 100) }));

// The bottom bar. Wide screens (PC, TV, tablet) get every control; phones keep play and next.
const sleepActive = () => !!(player.sleepAt || player.sleepAfterTrack);
const sleepButton = () => iconBtn('moon', 'Sleep timer', () => sheet('Sleep timer', sleepControls()), sleepActive() ? 'on' : '');
const likeButton = (t) => iconBtn('heart', isFav(t) ? 'Remove favorite' : 'Add favorite', () => toggleFav(t), isFav(t) ? 'on' : '');

function renderMini() {
  const t = player.current;
  mini.hidden = !t;
  if (!t) return;
  const focused = mini.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : '';
  const wide = (el) => { el.classList.add('wide'); return el; };
  mini.replaceChildren(
    h('button', { type: 'button', className: 'item', 'aria-label': 'Open now playing', onclick: openNow }, artBox(t.art), metaBox(t.title, t.artist)),
    h('div', { className: 'transport' },
      wide(iconBtn('shuffle', 'Shuffle', () => { player.setShuffle(!player.shuffle); renderMini(); }, player.shuffle ? 'on' : '')),
      wide(iconBtn('prev', 'Previous', () => player.prev())),
      playButton(), iconBtn('next', 'Next', () => player.next()),
      wide(repeatButton(renderMini))),
    h('div', { className: 'quick' }, wide(iconBtn('mic', 'Show lyrics', () => openLyrics())), sleepButton(), likeButton(t),
      window.mousikiDesktop?.player && iconBtn('miniplayer', 'Open Miniplayer', () => window.mousikiDesktop.player.open())),
    canSetVolume ? volumeControl('wide') : '',
    h('span', { className: 'bar' }));
  // Redrawing must not throw away the keyboard or TV remote focus.
  if (focused) {
    const again = [...mini.querySelectorAll('[aria-label]')].find((el) => el.getAttribute('aria-label') === focused || (focused.startsWith('Repeat') && el.getAttribute('aria-label').startsWith('Repeat')) || (/favorite$/.test(focused) && /favorite$/.test(el.getAttribute('aria-label'))) || (/^(Play|Pause)$/.test(focused) && el.classList.contains('play')));
    again?.focus({ preventScroll: true });
  }
  updateTime();
}

let panel = 'lyrics', lyrics = null, lyricsId = '', lyricLine = -1, lyricsOpen = false;
const lyricsSheet = $('#lyrics-sheet');
const wideNow = () => matchMedia('(min-aspect-ratio: 1/1) and (min-width: 600px)').matches;
function openLyrics() {
  const t = player.current;
  if (!t || t.type === 'radio') return toast('Lyrics are not available for live radio');
  if (!lyrics && lyricsId === t.id && lyrics !== 'loading') return toast('No lyrics found for this song');
  lyricsOpen = true;
  renderLyrics();
  lyricsSheet.inert = false;
  lyricsSheet.classList.add('open');
  loadLyrics();
}
function closeLyrics() {
  if (!lyricsOpen) return false;
  lyricsOpen = false;
  lyricsSheet.classList.remove('open');
  lyricsSheet.inert = true;
  (now.hidden ? mini.querySelector('[aria-label="Show lyrics"]') : now.querySelector('[aria-label="Lyrics"]'))?.focus();
  return true;
}
function renderLyrics() {
  const t = player.current;
  if (!t) return;
  lyricsSheet.replaceChildren(h('div', { className: 'lyrics-top' }, iconBtn('down', 'Close lyrics', closeLyrics), metaBox(t.title, t.artist)), lyricsBox(false));
  lyricLine = -1;
  updateTime();
}
function openNow() { now.hidden = false; $('#app').inert = true; renderNow(); loadLyrics(); now.querySelector('.play')?.focus(); }
function closeNow() { closeLyrics(); now.hidden = true; $('#app').inert = false; renderMini(); mini.querySelector('button')?.focus(); }

function renderNow() {
  const t = player.current;
  if (!t) return closeNow();
  const live = t.type === 'radio';
  const focusLabel = now.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : '';
  const toggleBtn = (name, label, on, fn) => iconBtn(name, label, () => { fn(); renderNow(); }, on ? 'on' : '');
  now.replaceChildren(h('div', { className: 'sheet-in' },
    h('div', { className: 'head' }, iconBtn('down', 'Close', closeNow), h('span', { className: 'muted' }, live ? 'Live radio' : t.album || 'Now playing'), iconBtn('more', 'Options', () => trackMenu(t))),
    artBox(t.art, 'cover'),
    h('div', { className: 'panel glass' },
      h('div', { className: 'head' }, metaBox(t.title, t.artist), h('span', { className: 'pair' }, sleepButton(), iconBtn('heart', isFav(t) ? 'Remove favorite' : 'Add favorite', () => toggleFav(t), isFav(t) ? 'on' : ''))),
      !live && h('input', { type: 'range', id: 'seek', min: 0, max: 1000, value: 0, 'aria-label': 'Position', oninput: (e) => player.seek((e.target.value / 1000) * player.duration) }),
      !live && h('div', { className: 'times' }, h('span', { id: 'elapsed' }), h('span', { id: 'total' })),
      !live && qualityText(t) && h('p', { className: 'quality muted', id: 'quality' }, `Lossless · ${qualityText(t)}`),
      h('div', { className: 'controls' },
        toggleBtn('shuffle', 'Shuffle', player.shuffle, () => player.setShuffle(!player.shuffle)),
        iconBtn('prev', 'Previous', () => player.prev()), playButton(), iconBtn('next', 'Next', () => player.next()),
        repeatButton(renderNow)),
      // Phones control volume with hardware buttons (and iOS ignores page volume).
      !/Android/i.test(navigator.userAgent) && canSetVolume && volumeControl()),
    h('div', { className: 'chips', style: 'justify-content:center' },
      h('button', { type: 'button', className: 'chip', 'aria-label': 'Lyrics', 'aria-pressed': String(wideNow() && panel === 'lyrics'), onclick: () => { if (wideNow()) { panel = 'lyrics'; renderNow(); loadLyrics(); } else openLyrics(); } }, 'Lyrics'),
      h('button', { type: 'button', className: 'chip', 'aria-pressed': String(panel === 'queue'), onclick: () => { panel = panel === 'queue' ? 'lyrics' : 'queue'; renderNow(); } }, 'Up next'),),
    wideNow() ? (panel === 'lyrics' ? lyricsBox() : queueBox()) : (panel === 'queue' ? queueBox() : null)));
  lyricLine = -1;
  updateTime();
  if (focusLabel) now.querySelector(`[aria-label="${CSS.escape(focusLabel)}"]`)?.focus({ preventScroll: true });
}

function lyricsBox(glass = true) {
  const box = h('div', { className: `lyrics${glass ? ' glass' : ''}`, id: 'lyrics' });
  if (player.current?.type === 'radio') box.append(h('p', {}, 'Lyrics are not available for live radio'));
  else if (!state.online && !lyrics) box.append(h('p', {}, 'Online lookups are off'));
  else if (lyrics === 'loading' || lyricsId !== player.current?.id) box.append(h('p', {}, 'Looking for lyrics…'));
  else if (!lyrics) box.append(h('p', {}, 'No lyrics found for this song'));
  else if (lyrics.synced.length) box.append(...lyrics.synced.map((l) => h('button', { type: 'button', onclick: () => player.seek(l.time) }, l.text || '♪')));
  else box.append(h('p', {}, lyrics.plain));
  return box;
}
function queueBox() {
  return h('ul', { className: 'list', style: 'width:100%' }, player.order.slice(player.pos, player.pos + 50).map((qi, n) => {
    const t = player.queue[qi];
    return h('li', { className: n === 0 ? 'active' : '' }, h('button', { type: 'button', className: 'item', onclick: () => player.jump(player.pos + n) }, artBox(t.art), metaBox(t.title, t.artist)));
  }));
}

async function loadLyrics() {
  const t = player.current;
  if (!t || t.type === 'radio' || lyricsId === t.id || !state.online) return;
  lyricsId = t.id;
  lyrics = 'loading';
  if (!now.hidden) renderNow();
  if (lyricsOpen) renderLyrics();
  // Wait briefly for the duration, which helps match the right version of a song.
  for (let i = 0; i < 20 && !player.duration && player.current === t; i++) await new Promise((r) => setTimeout(r, 150));
  let found = null, failed = false;
  try { found = await sources.lyricsFor(t, player.duration); } catch { failed = true; }
  if (lyricsId !== t.id) return;
  lyrics = found;
  if (!now.hidden) renderNow();
  if (lyricsOpen) renderLyrics();
  if (failed) lyricsId = ''; // try again next time
}

function updateTime() {
  const d = player.duration, ratio = d ? player.time / d : 0;
  const bar = mini.querySelector('.bar');
  if (bar) bar.style.transform = `scaleX(${ratio})`;
  if (now.hidden && !lyricsOpen) return;
  const seek = now.hidden ? null : $('#seek');
  if (seek) {
    seek.disabled = !d;
    seek.value = Math.round(ratio * 1000);
    $('#elapsed').textContent = formatTime(player.time);
    $('#total').textContent = formatTime(d);
  }
  if (lyrics?.synced?.length && lyricsId === player.current?.id && (lyricsOpen || (wideNow() && panel === 'lyrics'))) {
    let i = -1;
    while (i + 1 < lyrics.synced.length && lyrics.synced[i + 1].time <= player.time + 0.2) i++;
    if (i !== lyricLine) {
      lyricLine = i;
      const box = (lyricsOpen ? lyricsSheet : now).querySelector('.lyrics');
      if (!box) return;
      [...box.children].forEach((el, n) => el.classList.toggle('on', n === i));
      const on = box.children[i];
      if (on) box.scrollTop = on.offsetTop - box.offsetTop - box.clientHeight / 2 + on.clientHeight / 2;
    }
  }
}

async function fillCover(t) {
  if (t?.device && !t.art) {
    giveArt(t, () => { if (player.current?.id !== t.id) return; renderMini(); if (!now.hidden) renderNow(); player.refreshMetadata(); });
    return;
  }
  if (!state.online || !t || t.art || t.type !== 'local' || t.device) return;
  try {
    const art = await sources.coverFor(t);
    if (!art) return;
    t.art = art;
    const blob = await db.getBlob(t.id);
    if (blob) await db.addTrack(t, blob);
    renderMini();
    if (!now.hidden && player.current === t) renderNow();
  } catch { /* cover art is optional */ }
}

player.addEventListener('track', () => {
  renderMini();
  const t = player.current;
  view.querySelectorAll('li[data-id]').forEach((li) => li.classList.toggle('active', li.dataset.id === t?.id));
  if (!now.hidden) { renderNow(); loadLyrics(); }
  if (lyricsOpen) { if (t && t.type !== 'radio') renderLyrics(); else closeLyrics(); }
  fillCover(t);
  // Sample rate and bit depth of a lossless song on the phone or from a stream appear once its header is read.
  if (t && isLossless(t) && !t.quality) probe(t).then((q) => { if (q && player.current === t && !now.hidden) renderNow(); });
});
player.addEventListener('state', () => { document.body.classList.toggle('playing', player.playing); renderMini(); if (!now.hidden) renderNow(); });
player.addEventListener('bitperfect', () => document.querySelectorAll('.bit-perfect').forEach((el) => { if (player.bitPerfectNote) el.textContent = player.bitPerfectNote; }));
player.addEventListener('queue', () => { if (!now.hidden && panel === 'queue') renderNow(); });
player.addEventListener('time', updateTime);
player.addEventListener('volume', () => document.querySelectorAll('input[aria-label="Volume"]').forEach((el) => { el.value = Math.round(player.volume * 100); }));
player.addEventListener('message', (e) => toast(e.detail));
// What the desktop mini player shows when its lyrics button is on.
function miniLyrics() {
  const t = player.current;
  const say = (message) => ({ id: t?.id || '', message, synced: [], plain: '' });
  if (!t) return say('Nothing playing');
  if (t.type === 'radio') return say('Lyrics are not available for live radio');
  if (!state.online && lyricsId !== t.id) return say('Online lookups are off');
  if (lyricsId !== t.id) { loadLyrics(); return say('Looking for lyrics…'); }
  if (lyrics === 'loading') return say('Looking for lyrics…');
  if (!lyrics) return say('No lyrics found for this song');
  return { id: t.id, message: '', synced: lyrics.synced, plain: lyrics.plain };
}
initDesktop({ player, isFav, toggleFav, lyrics: miniLyrics });

// ---- Global events ----
function back() {
  if (dialog.open) { dialog.close(); return true; }
  if (closeLyrics()) return true;
  if (state.tab === 'favorites' && state.playlist) { state.playlist = null; render(); return true; }
  if (!now.hidden) { closeNow(); return true; }
  if (state.discover.album && state.tab === 'discover') { state.discover.album = null; render(); return true; }
  if (state.tab !== 'library') { go('library'); return true; }
  return false;
}
initKeys(player, { back, search: () => { if (!$('#search')) go('library'); $('#search')?.focus(); } });
// Android back button: step back through the app, and keep music playing at the top level.
if (window.Capacitor?.getPlatform?.() === 'android') {
  const App = window.capacitorExports.registerPlugin('App');
  App.addListener('backButton', () => { if (!back()) App.minimizeApp(); });
}
// Swipe up on the player for lyrics, down on the lyrics to put them away.
{
  let g = null;
  const begin = (e, atEdge) => { const t = e.touches[0]; g = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, edge: atEdge() } : null; };
  const vertical = (e) => { const t = e.changedTouches[0]; return g && { dx: t.clientX - g.x, dy: t.clientY - g.y }; };
  now.addEventListener('touchstart', (e) => {
    if (e.target.closest('input, .list, .chips, .icon, dialog')) { g = null; return; }
    begin(e, () => now.scrollHeight - now.scrollTop - now.clientHeight < 4);
  }, { passive: true });
  now.addEventListener('touchend', (e) => {
    const d = vertical(e);
    const edge = g?.edge;
    g = null;
    if (d && edge && !wideNow() && d.dy < -70 && -d.dy > Math.abs(d.dx) * 1.6) openLyrics();
  }, { passive: true });
  lyricsSheet.addEventListener('touchstart', (e) => begin(e, () => ($('#lyrics')?.scrollTop || 0) < 2), { passive: true });
  lyricsSheet.addEventListener('touchend', (e) => {
    const d = vertical(e);
    const top = g?.edge;
    g = null;
    if (d && top && d.dy > 90 && d.dy > Math.abs(d.dx) * 1.6) closeLyrics();
  }, { passive: true });
}
initSwipe((action) => {
  if (!player.current) return;
  if (action === 'next') player.next();
  else player.prev(true);
  if (!now.hidden) {
    const cover = now.querySelector('.cover');
    cover?.classList.remove('from-left', 'from-right');
    void cover?.offsetWidth;
    cover?.classList.add(action === 'next' ? 'from-right' : 'from-left');
  }
});
for (const id of ['#files', '#folder']) $(id).addEventListener('change', (e) => { importFiles(e.target.files).finally(() => { e.target.value = ''; }); });
document.addEventListener('dragover', (e) => { e.preventDefault(); view.classList.add('drop'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) view.classList.remove('drop'); });
document.addEventListener('drop', (e) => { e.preventDefault(); view.classList.remove('drop'); if (e.dataTransfer.files.length) importFiles(e.dataTransfer.files); });
window.addEventListener('pagehide', () => player.save());
document.addEventListener('visibilitychange', () => { if (document.hidden) player.save(); });
window.addEventListener('offline', () => toast('You are offline. Your own files still play.'));

async function init() {
  try {
    [state.library, state.favorites, state.playlists, state.online, state.autoScan, state.sort, state.onlyLossless, state.preferLossless] = await Promise.all(
      [db.allTracks(), db.get('favorites', []), db.get('playlists', []), db.get('online', true), db.get('autoScan', true), db.get('sort', 'title'),
        db.get('onlyLossless', false), db.get('preferLossless', false)]);
    player.bitPerfect = await db.get('bitPerfect', false);
    state.hiddenRadio = await db.get('hiddenRadio', []);
    state.plView = await db.get('plView', 'list');
    player.log = []; // the playback log lasts until the app is closed
    db.set('playlog', []).catch(() => {}); // and drops what older versions kept
    if (canScan()) {
      let chosen = await db.get('chosen', null);
      if (!chosen) { // first run of this version: keep what is in Favorites or a playlist
        chosen = [...state.favorites, ...state.playlists.flatMap((p) => p.tracks)].filter((t) => t.id.startsWith('local:device:')).map((t) => t.id);
        await db.set('chosen', chosen);
      }
      state.chosen = new Set(chosen);
      applyScan(await db.get('deviceTracks', [])); // last scan, shown at once
    }
    await player.restore([...state.library, ...state.scanned.filter((t) => !state.chosen.has(t.id))]);
  } catch (e) {
    console.error(e);
    toast('Storage is unavailable (private browsing?). Nothing will be saved.');
  }
  renderNav();
  render();
  renderMini();
  initScreen();
  if (state.autoScan && canScan()) {
    // The permission question is asked once on its own; after that only when you press Scan.
    const asked = await db.get('askedMusic', false).catch(() => true);
    if (!asked) await db.set('askedMusic', true).catch(() => {});
    scan({ ask: !asked });
  }
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !window.Capacitor?.isNativePlatform?.()) navigator.serviceWorker.register('sw.js').catch(() => {});
}
init();
