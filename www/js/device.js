// Finds music already on the device. Android uses the system media index, desktop scans the Music folder.
// iOS and plain browsers do not allow this; there, songs are added by hand.
import * as db from './db.js';
import { readTags } from './tags.js';
import { nameFromFile } from './util.js';

const android = () => window.Capacitor?.getPlatform?.() === 'android';
export const canScan = () => !!window.mousikiDesktop?.scanMusic || android();

const known = (v) => (v && v !== '<unknown>' ? v : '');

export function fromAndroid(song, toUrl) {
  const fallback = nameFromFile(song.name || 'Unknown');
  return {
    id: `local:device:${song.id}`, type: 'local', device: true,
    file: `${song.name}:${song.size}`,
    title: known(song.title) || fallback.title,
    artist: known(song.artist) || fallback.artist,
    album: known(song.album),
    added: song.added || 0,
    src: toUrl(song.uri), uri: song.uri, albumId: song.albumId || 0, art: '',
  };
}

let plugin;
let serverBase = '';
let serverFailed = false; // set when a song failed through the app's server: the rest of the session uses the older route
/** Forget the address of the on-phone server so the next song asks for it again. */
export function resetServer() { serverBase = ''; }
export function markServerFailed() { serverFailed = true; }

/** Which route songs on the phone are played through: 'auto' (server, older route if it fails), 'server' or 'old'. */
export function getRoute() { try { return localStorage.getItem('route') || 'auto'; } catch { return 'auto'; } }
export function setRoute(mode) { serverFailed = false; try { localStorage.setItem('route', mode); } catch { /* not saved */ } }
export let lastRoute = '';

async function urlFor(track, route) {
  if (route === 'server') {
    native();
    serverBase ||= (await plugin.server()).base;
    return serverBase + String(track.uri).split('/').pop();
  }
  return window.Capacitor.convertFileSrc(track.uri);
}

/**
 * Where to play a song found on the device from. The app's own server answers range requests properly, which is
 * what long files need; the older route (Capacitor's file handler) is the fallback and can be chosen in Settings.
 */
export async function deviceUrl(track, legacy = false) {
  if (!android() || !track.uri) return track.src;
  const mode = getRoute();
  let route = mode === 'old' || legacy || (mode === 'auto' && serverFailed) ? 'old' : 'server';
  try {
    const url = await urlFor(track, route);
    lastRoute = route;
    return url;
  } catch {
    route = 'old';
    lastRoute = route;
    return urlFor(track, route);
  }
}

/** Plays the first song of the phone through each route and reports what happened, for finding what goes wrong. */
export async function selfTest(track, say) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const route of ['server', 'old']) {
    say(`— ${route === 'server' ? 'App server' : 'Older route'} —`);
    let url;
    try { url = await urlFor(track, route); } catch (e) { say(`no address: ${e.message || e}`); continue; }
    try {
      const r = await fetch(url, { headers: { Range: 'bytes=0-1' } });
      say(`range request: HTTP ${r.status}, Content-Range ${r.headers.get('content-range')}, length ${r.headers.get('content-length')}`);
      await r.arrayBuffer();
    } catch (e) { say(`range request failed: ${e.message || e}`); }
    const el = new Audio();
    el.preload = 'auto';
    let failure = '';
    el.addEventListener('error', () => { failure = `error code ${el.error?.code} ${el.error?.message || ''}`; });
    const t0 = performance.now();
    el.src = url;
    try {
      await el.play();
      say(`started after ${Math.round(performance.now() - t0)} ms`);
      await wait(3000);
      say(`after 3 s: at ${el.currentTime.toFixed(1)} s of ${Number.isFinite(el.duration) ? el.duration.toFixed(0) : '?'} s`);
      if (Number.isFinite(el.duration) && el.duration > 20) {
        const before = performance.now();
        el.currentTime = el.duration * 0.6;
        await wait(3000);
        say(`jump to 60%: now at ${el.currentTime.toFixed(0)} s, ${el.currentTime > el.duration * 0.6 ? 'playing' : 'stuck'} (${Math.round(performance.now() - before)} ms)`);
      }
    } catch (e) { say(`could not play: ${e.name || ''} ${e.message || e}`); }
    if (failure) say(failure);
    el.pause(); el.removeAttribute('src'); el.load();
  }
  say('done');
}
const native = () => (plugin ||= window.capacitorExports.registerPlugin('DeviceMusic'));
async function scanAndroid(ask) {
  native();
  const { songs } = await plugin.scan({ ask });
  return songs.map((s) => fromAndroid(s, (uri) => window.Capacitor.convertFileSrc(uri)));
}

// Cover art is asked for song by song as rows scroll into view, three at a time, and remembered.
const artJobs = new Map();
let busy = 0;
const waiting = [];
const slot = () => new Promise((go) => { const run = () => { busy++; go(); }; busy < 3 ? run() : waiting.push(run); });
const release = () => { busy--; waiting.shift()?.(); };
export function deviceArt(track) {
  if (!android() || !track.uri) return Promise.resolve('');
  if (!artJobs.has(track.id)) {
    artJobs.set(track.id, (async () => {
      const key = `art:${track.id}`;
      const saved = await db.get(key, null).catch(() => null);
      if (saved !== null) return saved;
      await slot();
      let data = '';
      try { data = (await native().art({ uri: track.uri, albumId: track.albumId })).data || ''; } catch { /* no picture */ }
      finally { release(); }
      db.set(key, data).catch(() => {});
      return data;
    })());
  }
  return artJobs.get(track.id);
}

/** Looks like a File to the tag reader, but only downloads the bytes it asks for. */
const rangedFile = (url, name, size) => ({
  name, size,
  slice: (start, end) => ({
    arrayBuffer: async () => {
      const last = Math.min(end, size) - 1;
      if (last < start) return new ArrayBuffer(0);
      return (await fetch(url, { headers: { Range: `bytes=${start}-${last}` } })).arrayBuffer();
    },
  }),
});

async function scanDesktop(thumbnail) {
  const files = await window.mousikiDesktop.scanMusic();
  const cache = await db.get('tagCache', {});
  const next = {};
  const tracks = [];
  for (const f of files) {
    const key = `${f.id}:${f.mtime}`;
    const src = `app://mousiki/_music/${f.id}`;
    let info = cache[key];
    if (!info) {
      const tags = await readTags(rangedFile(src, f.name, f.size));
      const fallback = nameFromFile(f.name);
      info = { title: tags.title || fallback.title, artist: tags.artist || fallback.artist, album: tags.album || '', art: tags.picture ? await thumbnail(tags.picture) : '' };
    }
    next[key] = info;
    tracks.push({ id: `local:device:${f.id}`, type: 'local', device: true, file: `${f.name}:${f.size}`, added: f.mtime, src, ...info });
  }
  await db.set('tagCache', next);
  return tracks;
}

/** Returns the songs found. Throws with code 'DENIED' if the user has not allowed access. */
export const scanDevice = ({ ask = false, thumbnail } = {}) => (android() ? scanAndroid(ask) : scanDesktop(thumbnail));
