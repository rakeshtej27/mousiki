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
/** Forget the address of the on-phone server so the next song asks for it again. */
export function resetServer() { serverBase = ''; }
/**
 * Where to play a song found on the device from. On Android a private server inside the app answers range
 * requests properly (long files start at once and can be jumped around). `legacy` uses the older route as a fallback.
 */
export async function deviceUrl(track, legacy = false) {
  if (!android() || !track.uri) return track.src;
  if (!legacy) {
    try {
      native();
      serverBase ||= (await plugin.server()).base;
      return serverBase + String(track.uri).split('/').pop();
    } catch { /* fall through to the older route */ }
  }
  return window.Capacitor.convertFileSrc(track.uri);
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
