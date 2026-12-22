// Lossless audio: which songs are lossless and what their real quality is, read from the file header.
import { sniffAlac } from './convert.js';
const NAMES = { flac: 'FLAC', wav: 'WAV', wave: 'WAV', aif: 'AIFF', aiff: 'AIFF', alac: 'ALAC', ape: 'APE', wv: 'WavPack' };

/** The file extension a track came from: device songs and imports keep their file name in `file` or `id`, streams in `url`. */
export function extOf(t) {
  if (/^[a-z0-9]{2,5}$/i.test(t?.format || '')) return t.format.toLowerCase(); // a format found by reading the file ('alac')
  const s = String(t?.format || t?.file || t?.name || t?.url || t?.id || '').split(/[?#]/)[0];
  const m = s.match(/\.([a-z0-9]{2,5})(?::\d+)?$/i);
  return m ? m[1].toLowerCase() : '';
}
export const losslessName = (t) => (t?.type === 'radio' ? '' : NAMES[extOf(t)] || '');
export const isLossless = (t) => !!losslessName(t);

const be16 = (b, o) => (b[o] << 8) | b[o + 1];
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const le16 = (b, o) => b[o] | (b[o + 1] << 8);
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));

/** FLAC: the STREAMINFO block right after the "fLaC" marker holds sample rate, channels and bit depth. */
function flac(b) {
  if (b.length < 26 || ascii(b, 0, 4) !== 'fLaC' || (b[4] & 0x7f) !== 0) return null;
  const rate = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
  const channels = ((b[20] >> 1) & 7) + 1;
  const bits = (((b[20] & 1) << 4) | (b[21] >> 4)) + 1;
  return rate ? { codec: 'FLAC', rate, bits, channels } : null;
}

/** WAV: the "fmt " chunk (it can come after other chunks such as JUNK or bext). */
function wav(b) {
  if (b.length < 28 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WAVE') return null;
  for (let o = 12; o + 8 <= b.length;) {
    const id = ascii(b, o, 4), size = le32(b, o + 4);
    if (id === 'fmt ' && o + 24 <= b.length) {
      const tag = le16(b, o + 8), channels = le16(b, o + 10), rate = le32(b, o + 12), bits = le16(b, o + 22);
      const pcm = tag === 1 || tag === 3 || tag === 0xfffe;
      return pcm && rate && bits ? { codec: 'WAV', rate, bits, channels, float: tag === 3 } : null;
    }
    o += 8 + size + (size & 1);
  }
  return null;
}

/** AIFF / AIFC: the "COMM" chunk holds channels, bit depth and the sample rate as an 80-bit float. */
function aiff(b) {
  if (b.length < 12 || ascii(b, 0, 4) !== 'FORM' || !/^AIF[FC]$/.test(ascii(b, 8, 4))) return null;
  for (let o = 12; o + 8 <= b.length;) {
    const id = ascii(b, o, 4), size = be32(b, o + 4);
    if (id === 'COMM' && o + 26 <= b.length) {
      const exp = ((b[o + 16] & 0x7f) << 8) | b[o + 17];
      const rate = Math.round((be32(b, o + 18) * 4294967296 + be32(b, o + 22)) * 2 ** (exp - 16383 - 63));
      const bits = be16(b, o + 14), channels = be16(b, o + 8);
      return rate && bits && channels ? { codec: 'AIFF', rate, bits, channels } : null;
    }
    o += 8 + size + (size & 1);
  }
  return null;
}

/** Reads sample rate, bit depth and channels from the first bytes of a FLAC, WAV or AIFF file. Null for anything else. */
export const parseQuality = (bytes) => flac(bytes) || wav(bytes) || aiff(bytes);

/** "FLAC · 24-bit / 96 kHz" */
export function describe(q) {
  if (!q) return '';
  const khz = `${Number((q.rate / 1000).toFixed(1))} kHz`;
  const layout = q.channels === 1 ? ' · mono' : q.channels > 2 ? ` · ${q.channels} channels` : '';
  return `${q.codec} · ${q.float ? '32-bit float' : `${q.bits}-bit`} / ${khz}${layout}`;
}

/** A File picked on this device. */
export async function readQuality(file) {
  try {
    // An .m4a is lossless only when it holds ALAC (not AAC): that is found in the file's index box, wherever it sits.
    if (/\.(m4a|mp4)$/i.test(file.name || '')) return await sniffAlac(file);
    return parseQuality(new Uint8Array(await file.slice(0, 4096).arrayBuffer()));
  } catch { return null; }
}

const found = new Map();
/** Quality of a lossless song that is not a picked File (songs on the phone, streams): the first few KB are fetched once. */
export async function probe(t, fetcher = fetch) {
  if (!isLossless(t)) return null;
  if (t.quality) return t.quality;
  if (found.has(t.id)) return found.get(t.id);
  const url = t.src || t.url;
  let q = null;
  if (url && /^(flac|wav|wave|aif|aiff)$/.test(extOf(t))) {
    try {
      const res = await fetcher(url, { headers: { Range: 'bytes=0-4095' } });
      const reader = res.body.getReader();
      const chunks = []; let got = 0;
      while (got < 4096) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; }
      reader.cancel().catch(() => {});
      const all = new Uint8Array(got);
      let at = 0; for (const c of chunks) { all.set(c.subarray(0, Math.min(c.length, got - at)), at); at += c.length; }
      q = parseQuality(all);
    } catch { q = null; }
  }
  found.set(t.id, q);
  return q;
}
export const known = (t) => t?.quality || found.get(t?.id) || null;

/** What to show next to a song: "FLAC · 24-bit / 96 kHz" when known, otherwise just "FLAC". Empty for lossy songs. */
export const qualityText = (t) => describe(known(t)) || losslessName(t);
