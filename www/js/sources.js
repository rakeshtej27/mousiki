// Online sources. All are open APIs that need no account or key.
import * as db from './db.js';
import { cleanQuery, parseLrc } from './util.js';

async function getJson(url, ms = 9000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ---- Radio Browser (several mirrors, so one being down is not fatal) ----
const MIRRORS = ['de1', 'de2', 'nl1', 'at1', 'fi1', 'all'].map((s) => `https://${s}.api.radio-browser.info`);
let mirror = 0;
async function radioApi(path) {
  let last;
  for (let i = 0; i < MIRRORS.length; i++) {
    const at = (mirror + i) % MIRRORS.length;
    try {
      const data = await getJson(MIRRORS[at] + path, 6000);
      mirror = at;
      return data;
    } catch (e) { last = e; }
  }
  throw last;
}

export async function searchRadio({ name = '', tag = '', country = '' } = {}) {
  // https only: plain http streams are blocked by phone and browser security rules.
  const p = new URLSearchParams({ hidebroken: 'true', is_https: 'true', order: 'clickcount', reverse: 'true', limit: '80' });
  if (name) p.set('name', name);
  if (tag) p.set('tag', tag);
  if (country) p.set('countrycode', country);
  const rows = await radioApi(`/json/stations/search?${p}`);
  const seen = new Set();
  return rows.map((s) => ({
    id: `radio:${s.stationuuid}`,
    type: 'radio',
    title: (s.name || 'Unnamed station').trim(),
    artist: [s.country, (s.tags || '').split(',').slice(0, 3).join(', ')].filter(Boolean).join(' · '),
    album: '',
    url: s.url_resolved || s.url,
    hls: !!+s.hls,
    art: /^https:/.test(s.favicon) ? s.favicon : '',
  })).filter((s) => /^https:/.test(s.url) && !seen.has(s.url) && seen.add(s.url));
}

export const countRadioClick = (id) => radioApi(`/json/url/${encodeURIComponent(id.slice(6))}`).catch(() => {});

// ---- Internet Archive (netlabels and live-concert collections) ----
export async function searchArchive(query) {
  const q = cleanQuery(query);
  const p = new URLSearchParams({
    q: `${q ? `(${q}) AND ` : ''}mediatype:audio AND (collection:netlabels OR collection:etree)`,
    rows: '48', output: 'json', 'sort[]': 'downloads desc',
  });
  for (const f of ['identifier', 'title', 'creator']) p.append('fl[]', f);
  const data = await getJson(`https://archive.org/advancedsearch.php?${p}`, 15000);
  return (data.response?.docs || []).map((d) => ({
    identifier: d.identifier,
    title: String([d.title].flat()[0] || d.identifier),
    artist: String([d.creator].flat()[0] || 'Unknown artist'),
    art: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
  }));
}

/** The playable files of an Internet Archive item. With `lossless`, FLAC files are used when the item has them. */
export function archiveTracksFrom(item, data, { lossless = false } = {}) {
  const files = (data.files || []).filter((f) => f.private !== 'true' && f.private !== true); // restricted files cannot be played
  const by = (re) => files.filter((f) => re.test(f.name));
  const flac = lossless ? by(/\.flac$/i) : [];
  const mp3 = by(/\.mp3$/i);
  const pool = flac.length ? flac : mp3.length ? mp3 : by(/\.(ogg|m4a)$/i);
  return pool.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map((f) => ({
    id: `ia:${item.identifier}/${f.name}`,
    type: 'stream',
    title: f.title || f.name.replace(/\.[^.]+$/, ''),
    artist: f.artist || f.creator || item.artist,
    album: item.title,
    url: `https://archive.org/download/${encodeURIComponent(item.identifier)}/${f.name.split('/').map(encodeURIComponent).join('/')}`,
    art: item.art,
  }));
}

export async function archiveTracks(item, options) {
  return archiveTracksFrom(item, await getJson(`https://archive.org/metadata/${encodeURIComponent(item.identifier)}`, 15000), options);
}

// ---- Lyrics (LRCLIB) ----
export async function lyricsFor(track, duration) {
  const key = `lyrics:${track.id}`;
  const cached = await db.get(key);
  if (cached) return cached;
  if (!track.title) return null;
  let hit = null;
  if (track.artist) {
    const p = new URLSearchParams({ track_name: track.title, artist_name: track.artist });
    if (track.album) p.set('album_name', track.album);
    if (duration) p.set('duration', String(Math.round(duration)));
    hit = await getJson(`https://lrclib.net/api/get?${p}`).catch((e) => { if (e.status === 404) return null; throw e; });
  }
  if (!hit) {
    const p = new URLSearchParams({ track_name: track.title });
    if (track.artist) p.set('artist_name', track.artist);
    const rows = await getJson(`https://lrclib.net/api/search?${p}`);
    // Only accept a result whose length is close, so we do not show the wrong song's words.
    hit = rows.find((r) => !duration || Math.abs(r.duration - duration) < 5) || null;
  }
  if (!hit) return null;
  const result = { synced: parseLrc(hit.syncedLyrics), plain: hit.plainLyrics || '' };
  if (!result.synced.length && !result.plain) return null;
  await db.set(key, result).catch(() => {});
  return result;
}

// ---- Cover art fallback (iTunes Search) ----
export async function coverFor(track) {
  if (!track.artist || !track.title) return '';
  const p = new URLSearchParams({ term: `${track.artist} ${track.title}`, entity: 'song', limit: '1' });
  const data = await getJson(`https://itunes.apple.com/search?${p}`);
  return data.results?.[0]?.artworkUrl100?.replace('100x100', '600x600') || '';
}
