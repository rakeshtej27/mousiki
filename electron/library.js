// Scans the computer for music and serves only the files that scan found.
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { Readable } = require('stream');

const TYPES = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.aif': 'audio/aiff', '.aiff': 'audio/aiff' };
const MAX_FILES = 10000;
// Outside the Music folder, smaller files are mostly game and app sound effects.
const MIN_OTHER = 500 * 1024;
// Folders that hold the system and installed programs, not the user's music.
const SKIP = new Set(['windows', 'windows.old', 'program files', 'program files (x86)', 'programdata', 'appdata', '$recycle.bin',
  'system volume information', 'recovery', 'perflogs', 'msocache', 'node_modules', 'steamapps']);
const found = new Map();

async function walk(dir, depth, out, files, root = false, options = {}) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); }
  catch (e) {
    if (root && !options.whole) throw new Error(`Could not read music folder ${dir}: ${e.message}`);
    return;
  }
  for (const e of entries) {
    if (out.length >= MAX_FILES) return;
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth < 12 && !(options.whole && (SKIP.has(e.name.toLowerCase()) || options.skip?.has(full)))) await walk(full, depth + 1, out, files, false, options);
    }
    else if (e.isFile() && TYPES[path.extname(e.name).toLowerCase()]) {
      const stat = await fsp.stat(full).catch(() => null);
      if (!stat || stat.size < (options.whole && !options.music?.some((m) => full.startsWith(m + path.sep)) ? MIN_OTHER : 20 * 1024)) continue;
      const id = crypto.createHash('sha1').update(full).digest('hex');
      if (files.has(id)) continue;
      files.set(id, full);
      out.push({ id, name: e.name, path: full, size: stat.size, mtime: Math.round(stat.mtimeMs) });
    }
  }
}

async function scan(roots, options) {
  if (!Array.isArray(roots)) roots = [roots];
  const out = [];
  const files = new Map();
  for (const root of [...new Set(roots.filter((value) => typeof value === 'string' && value))]) {
    if (out.length >= MAX_FILES) break;
    await walk(root, 0, out, files, true, options);
  }
  found.clear();
  for (const [id, file] of files) found.set(id, file);
  return out;
}

/** Where to look: the Music folder first so it is never cut off by the limit, then the user folder, then every drive. */
async function computerRoots({ music, home }) {
  const roots = [music, home];
  if (process.platform === 'win32') {
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      const drive = `${letter}:\\`;
      if (await fsp.access(drive).then(() => true, () => false)) roots.push(drive);
    }
  } else if (process.platform === 'darwin') roots.push('/Volumes');
  else roots.push('/media', '/mnt', '/run/media');
  return roots;
}

async function scanComputer({ music, home }) {
  // ~/Library on macOS is app data.
  const skip = new Set(process.platform === 'darwin' ? [path.join(home, 'Library')] : []);
  return scan(await computerRoots({ music, home }), { whole: true, music: [path.normalize(music)], skip });
}

/** Streams a scanned file, honouring Range requests so seeking works. */
async function serve(id, request) {
  const file = found.get(id);
  const stat = file && (await fsp.stat(file).catch(() => null));
  if (!stat) return new Response('Not found', { status: 404 });
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  let start = 0, end = stat.size - 1;
  if (match) {
    if (match[1]) { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
    else start = Math.max(0, stat.size - Number(match[2]));
  }
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
  const headers = { 'Content-Type': TYPES[path.extname(file).toLowerCase()], 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1) };
  if (match) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
  return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status: match ? 206 : 200, headers });
}

/** The scanned files, kept between runs so library songs play at once, before the next scan has finished. */
const index = () => Object.fromEntries(found);
function restore(saved) {
  for (const [id, file] of Object.entries(saved || {})) if (typeof file === 'string' && TYPES[path.extname(file).toLowerCase()]) found.set(id, file);
}
const pathOf = (id) => found.get(id) || '';

module.exports = { scan, scanComputer, serve, index, restore, pathOf, TYPES };

