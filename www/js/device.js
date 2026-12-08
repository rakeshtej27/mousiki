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
    src: toUrl(song.uri),
    art: song.albumId ? toUrl(`content://media/external/audio/albumart/${song.albumId}`) : '',
  };
}

let plugin;
async function scanAndroid(ask) {
  plugin ||= window.capacitorExports.registerPlugin('DeviceMusic');
  const { songs } = await plugin.scan({ ask });
  return songs.map((s) => fromAndroid(s, (uri) => window.Capacitor.convertFileSrc(uri)));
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
