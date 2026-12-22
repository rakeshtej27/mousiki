// Turns lossless files that the browser engine cannot play (ALAC in .m4a, and AIFF) into plain PCM WAV, sample for sample.
// Nothing is lost: the WAV holds exactly the samples that were in the original file.
//
// The ALAC decoder is a JavaScript port of Apple's reference decoder (http://alac.macosforge.org, Apache License 2.0),
// following the port by Jens Nockert and Devon Govett (https://github.com/audiocogs/alac.js, Apache License 2.0),
// extended here to 20, 24 and 32-bit audio and fitted to a small MP4 reader.
//
// Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with
// the License. You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0. Unless required by
// applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.

const be16 = (b, o) => (b[o] << 8) | b[o + 1];
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
const MAX_WAV = 600 * 1024 * 1024; // bytes; a longer file is not converted in memory

function wavHeader(rate, channels, bytes, dataLength) {
  const h = new DataView(new ArrayBuffer(44));
  const text = (o, s) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  text(0, 'RIFF'); h.setUint32(4, 36 + dataLength, true); text(8, 'WAVE'); text(12, 'fmt '); h.setUint32(16, 16, true);
  h.setUint16(20, 1, true); h.setUint16(22, channels, true); h.setUint32(24, rate, true);
  h.setUint32(28, rate * channels * bytes, true); h.setUint16(32, channels * bytes, true); h.setUint16(34, bytes * 8, true);
  text(36, 'data'); h.setUint32(40, dataLength, true);
  return new Uint8Array(h.buffer);
}

// ---------------------------------------------------------------- AIFF

/** AIFF / AIFC with PCM samples (big endian, or little endian "sowt") to WAV. */
export function aiffToWav(input) {
  const b = new Uint8Array(input);
  if (b.length < 12 || ascii(b, 0, 4) !== 'FORM' || !/^AIF[FC]$/.test(ascii(b, 8, 4))) throw new Error('Not an AIFF file');
  let comm = null, data = null;
  for (let o = 12; o + 8 <= b.length;) {
    const id = ascii(b, o, 4), size = be32(b, o + 4);
    if (id === 'COMM') {
      const compression = size >= 22 ? ascii(b, o + 26, 4) : 'NONE';
      if (compression !== 'NONE' && compression !== 'sowt') throw new Error(`AIFF compression "${compression}" is not supported`);
      const exp = ((b[o + 16] & 0x7f) << 8) | b[o + 17];
      const mant = be32(b, o + 18) * 4294967296 + be32(b, o + 22);
      comm = { channels: be16(b, o + 8), bits: be16(b, o + 14), rate: Math.round(mant * 2 ** (exp - 16383 - 63)), little: compression === 'sowt' };
    } else if (id === 'SSND') {
      const skip = be32(b, o + 8);
      data = b.subarray(o + 16 + skip, Math.min(b.length, o + 8 + size));
    }
    o += 8 + size + (size & 1);
  }
  if (!comm || !data || !comm.channels || !comm.rate) throw new Error('AIFF header is incomplete');
  const bytes = Math.ceil(comm.bits / 8);
  if (bytes < 1 || bytes > 4) throw new Error(`${comm.bits}-bit AIFF is not supported`);
  if (data.length + 44 > MAX_WAV) throw new Error('This file is too long to convert');
  const frame = bytes * comm.channels;
  const pcm = new Uint8Array(data.length - (data.length % frame));
  if (comm.little || bytes === 1) pcm.set(data.subarray(0, pcm.length));
  else for (let i = 0; i < pcm.length; i += bytes) for (let k = 0; k < bytes; k++) pcm[i + k] = data[i + bytes - 1 - k];
  if (bytes === 1) for (let i = 0; i < pcm.length; i++) pcm[i] = (pcm[i] + 128) & 255; // AIFF 8-bit is signed, WAV 8-bit is not
  return new Blob([wavHeader(comm.rate, comm.channels, bytes, pcm.length), pcm], { type: 'audio/wav' });
}

// ---------------------------------------------------------------- MP4 reader (just what ALAC needs)

function* boxes(b, start, end) {
  for (let o = start; o + 8 <= end;) {
    let size = be32(b, o), head = 8;
    if (size === 1) { size = be32(b, o + 8) * 4294967296 + be32(b, o + 12); head = 16; } else if (size === 0) size = end - o;
    if (size < head || o + size > end) return;
    yield { type: ascii(b, o + 4, 4), start: o + head, end: o + size };
    o += size;
  }
}
const child = (b, parent, type) => { for (const x of boxes(b, parent.start, parent.end)) if (x.type === type) return x; return null; };

/**
 * Finds the ALAC track in a "moov" box: its decoder settings and where each frame of audio sits in the file.
 * Returns null when the file holds some other audio (AAC, for example).
 */
export function alacTrack(b, moov) {
  for (const trak of boxes(b, moov.start, moov.end)) {
    if (trak.type !== 'trak') continue;
    const mdia = child(b, trak, 'mdia'), minf = mdia && child(b, mdia, 'minf'), table = minf && child(b, minf, 'stbl');
    const stsd = table && child(b, table, 'stsd');
    if (!stsd) continue;
    const entry = [...boxes(b, stsd.start + 8, stsd.end)][0];
    if (!entry || entry.type !== 'alac') continue;
    const cfgBox = child(b, { start: entry.start + 28, end: entry.end }, 'alac');
    if (!cfgBox || cfgBox.end - cfgBox.start < 28) continue;
    const c = cfgBox.start + 4;
    const cfg = { frameLength: be32(b, c), bitDepth: b[c + 5], pb: b[c + 6], mb: b[c + 7], kb: b[c + 8], numChannels: b[c + 9],
      maxRun: be16(b, c + 10), maxFrameBytes: be32(b, c + 12), avgBitRate: be32(b, c + 16), sampleRate: be32(b, c + 20) };
    const stsz = child(b, table, 'stsz'), stsc = child(b, table, 'stsc'), co = child(b, table, 'stco') || child(b, table, 'co64');
    if (!stsz || !stsc || !co) continue;
    const fixed = be32(b, stsz.start + 4), count = be32(b, stsz.start + 8);
    const sizes = (i) => (fixed || be32(b, stsz.start + 12 + i * 4));
    const runs = be32(b, stsc.start + 4), chunks = be32(b, co.start + 4), wide = co.type === 'co64';
    const frames = [];
    for (let r = 0; r < runs; r++) {
      const first = be32(b, stsc.start + 8 + r * 12), per = be32(b, stsc.start + 12 + r * 12);
      const last = r + 1 < runs ? be32(b, stsc.start + 8 + (r + 1) * 12) : chunks + 1;
      for (let ch = first; ch < last; ch++) {
        let at = wide ? be32(b, co.start + 8 + (ch - 1) * 8) * 4294967296 + be32(b, co.start + 12 + (ch - 1) * 8) : be32(b, co.start + 8 + (ch - 1) * 4);
        for (let k = 0; k < per && frames.length < count; k++) { const size = sizes(frames.length); frames.push([at, size]); at += size; }
      }
    }
    return { cfg, frames };
  }
  return null;
}

/**
 * Is this .m4a / .mp4 file ALAC (lossless) rather than AAC? `file` is a File or anything with slice(a, b).arrayBuffer().
 * Walks the top-level boxes (the "moov" index can sit at the end) and reads only that one. Returns quality or null.
 */
export async function sniffAlac(file) {
  const size = file.size;
  const read = async (a, n) => new Uint8Array(await file.slice(a, Math.min(size, a + n)).arrayBuffer());
  for (let at = 0, hops = 0; at + 8 <= size && hops < 64; hops++) {
    const head = await read(at, 16);
    let len = be32(head, 0);
    if (len === 1) len = be32(head, 8) * 4294967296 + be32(head, 12); else if (len === 0) len = size - at;
    if (len < 8) return null;
    if (ascii(head, 4, 4) === 'moov') {
      if (len > 32 * 1024 * 1024) return null;
      const b = await read(at, len);
      const t = alacTrack(b, { start: 8, end: b.length });
      return t ? { codec: 'ALAC', rate: t.cfg.sampleRate, bits: t.cfg.bitDepth, channels: t.cfg.numChannels } : null;
    }
    at += len;
  }
  return null;
}

// ---------------------------------------------------------------- ALAC decoder

const QBSHIFT = 9, QB = 1 << QBSHIFT, MMULSHIFT = 2, MDENSHIFT = QBSHIFT - MMULSHIFT - 1, MOFF = 1 << (MDENSHIFT - 2);
const N_MAX_MEAN_CLAMP = 0xffff, N_MEAN_CLAMP_VAL = 0xffff, BITOFF = 24, MAX_PREFIX_16 = 9, MAX_PREFIX_32 = 9;

class Bits {
  constructor(buf) { this.b = buf; this.pos = 0; }
  peek32() {
    const b = this.b, i = this.pos >> 3, s = this.pos & 7;
    const hi = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    return s ? ((hi << s) | (b[i + 4] >>> (8 - s))) >>> 0 : hi;
  }
  read(n) { if (!n) return 0; const v = this.peek32() >>> (32 - n); this.pos += n; return v; }
  align() { this.pos = (this.pos + 7) & ~7; }
}

function dynGet16(bits, m, k) {
  let stream = bits.peek32() | 0;
  const prefix = Math.clz32(~stream);
  if (prefix >= MAX_PREFIX_16) {
    bits.pos += MAX_PREFIX_16 + 16;
    stream <<= MAX_PREFIX_16;
    return stream >>> 16;
  }
  bits.pos += prefix + k;
  stream <<= prefix + 1;
  const v = stream >>> (32 - k);
  let result = prefix * m + v - 1;
  if (v < 2) result -= v - 1; else bits.pos += 1;
  return result;
}

function dynGet32(bits, m, k, maxBits) {
  let stream = bits.peek32() | 0;
  let result = Math.clz32(~stream);
  if (result >= MAX_PREFIX_32) { bits.pos += MAX_PREFIX_32; return bits.read(maxBits); }
  bits.pos += result + 1;
  if (k !== 1) {
    stream <<= result + 1;
    result *= m;
    const v = stream >>> (32 - k);
    bits.pos += k - 1;
    if (v > 1) { result += v - 1; bits.pos += 1; }
  }
  return result;
}

function dynDecomp(bits, pc, samples, maxSize, mb0, pb, kb) {
  const wb = (1 << kb) - 1;
  let mb = mb0, zmode = 0, c = 0;
  while (c < samples) {
    let m = mb >>> QBSHIFT;
    let k = Math.min(31 - Math.clz32(m + 3), kb);
    m = (1 << k) - 1;
    let n = dynGet32(bits, m, k, maxSize);
    const nd = n + zmode;
    pc[c++] = ((nd + 1) >>> 1) * (-(nd & 1) | 1);
    mb = pb * (n + zmode) + mb - ((pb * mb) >> QBSHIFT);
    if (n > N_MAX_MEAN_CLAMP) mb = N_MEAN_CLAMP_VAL;
    zmode = 0;
    if (((mb << MMULSHIFT) < QB) && c < samples) {
      zmode = 1;
      k = Math.clz32(mb) - BITOFF + ((mb + MOFF) >> MDENSHIFT);
      const mz = ((1 << k) - 1) & wb;
      n = dynGet16(bits, mz, k);
      if (c + n > samples) throw new Error('ALAC data is damaged');
      for (let j = 0; j < n; j++) pc[c++] = 0;
      if (n >= 65535) zmode = 0;
      mb = 0;
    }
  }
}

const sign = (x) => (-x >>> 31) | (x >> 31);

function unpcBlock(pc1, out, num, coefs, active, chanBits, denShift) {
  const chanShift = 32 - chanBits, denHalf = 1 << (denShift - 1);
  out[0] = pc1[0];
  if (active === 0) { for (let i = 0; i < num; i++) out[i] = pc1[i]; return; }
  if (active === 31) {
    let prev = out[0];
    for (let i = 1; i < num; i++) { prev = ((pc1[i] + prev) << chanShift) >> chanShift; out[i] = prev; }
    return;
  }
  for (let i = 1; i <= active; i++) out[i] = ((pc1[i] + out[i - 1]) << chanShift) >> chanShift;
  const lim = active + 1;
  for (let i = lim; i < num; i++) {
    let sum = 0;
    const top = out[i - lim], offset = i - 1;
    for (let j = 0; j < active; j++) sum += coefs[j] * (out[offset - j] - top);
    let del = pc1[i], del0 = del;
    const sg = sign(del);
    del += top + ((sum + denHalf) >> denShift);
    out[i] = (del << chanShift) >> chanShift;
    if (sg > 0) {
      for (let j = active - 1; j >= 0; j--) {
        const dd = top - out[offset - j], sgn = sign(dd);
        coefs[j] -= sgn;
        del0 -= (active - j) * ((sgn * dd) >> denShift);
        if (del0 <= 0) break;
      }
    } else if (sg < 0) {
      for (let j = active - 1; j >= 0; j--) {
        const dd = top - out[offset - j], sgn = sign(dd);
        coefs[j] += sgn;
        del0 -= (active - j) * ((-sgn * dd) >> denShift);
        if (del0 >= 0) break;
      }
    }
  }
}

/** Decodes one ALAC frame into `out` (interleaved). Returns how many samples per channel the frame held. */
function decodeFrame(bits, cfg, st, out) {
  const nch = cfg.numChannels;
  let samples = cfg.frameLength, channelIndex = 0;
  for (;;) {
    const tag = bits.read(3);
    if (tag === 0 || tag === 1 || tag === 3) { // single channel, channel pair, LFE
      const channels = tag === 1 ? 2 : 1;
      if (channelIndex + channels > nch) throw new Error('ALAC frame has too many channels');
      bits.read(4);
      if (bits.read(12) !== 0) throw new Error('ALAC data is damaged');
      const partial = bits.read(1);
      let bytesShifted = bits.read(2);
      const escape = bits.read(1);
      if (bytesShifted === 3) throw new Error('ALAC data is damaged');
      if (partial) { samples = bits.read(32); if (samples > cfg.frameLength) throw new Error('ALAC data is damaged'); }
      let mixBits = 0, mixRes = 0, shiftPos = 0;
      const shift = bytesShifted * 8;
      if (!escape) {
        const chanBits = cfg.bitDepth - shift + channels - 1;
        mixBits = bits.read(8);
        mixRes = bits.read(8);
        const mode = [], denShift = [], pbFactor = [], num = [], coefs = [];
        for (let ch = 0; ch < channels; ch++) {
          mode[ch] = bits.read(4); denShift[ch] = bits.read(4); pbFactor[ch] = bits.read(3); num[ch] = bits.read(5);
          const table = coefs[ch] = new Int16Array(32);
          for (let i = 0; i < num[ch]; i++) table[i] = bits.read(16);
        }
        if (bytesShifted) { shiftPos = bits.pos; bits.pos += shift * channels * samples; }
        for (let ch = 0; ch < channels; ch++) {
          dynDecomp(bits, st.predictor, samples, chanBits, cfg.mb, (cfg.pb * pbFactor[ch]) >> 2, cfg.kb);
          if (mode[ch] === 0) unpcBlock(st.predictor, st.mix[ch], samples, coefs[ch], num[ch], chanBits, denShift[ch]);
          else {
            unpcBlock(st.predictor, st.predictor, samples, null, 31, chanBits, 0);
            unpcBlock(st.predictor, st.mix[ch], samples, coefs[ch], num[ch], chanBits, denShift[ch]);
          }
        }
      } else {
        const chanBits = cfg.bitDepth, back = 32 - chanBits;
        for (let i = 0; i < samples; i++) for (let ch = 0; ch < channels; ch++) st.mix[ch][i] = (bits.read(chanBits) << back) >> back;
        bytesShifted = 0;
      }
      let low = null;
      if (bytesShifted) {
        const sb = new Bits(bits.b); sb.pos = shiftPos;
        low = st.low;
        for (let i = 0; i < samples * channels; i++) low[i] = sb.read(shift);
      }
      const mask = bytesShifted ? (1 << shift) - 1 : 0, u = st.mix[0], v = st.mix[1];
      if (channels === 2) {
        for (let i = 0; i < samples; i++) {
          let l, r;
          if (mixRes !== 0) { l = u[i] + v[i] - ((mixRes * v[i]) >> mixBits); r = l - v[i]; } else { l = u[i]; r = v[i]; }
          if (low) { l = (l << shift) | (low[i * 2] & mask); r = (r << shift) | (low[i * 2 + 1] & mask); }
          out[i * nch + channelIndex] = l;
          out[i * nch + channelIndex + 1] = r;
        }
      } else {
        for (let i = 0; i < samples; i++) out[i * nch + channelIndex] = low ? (u[i] << shift) | (low[i] & mask) : u[i];
      }
      channelIndex += channels;
    } else if (tag === 4) { // data stream element: skipped
      bits.read(4);
      const align = bits.read(1);
      let count = bits.read(8);
      if (count === 255) count += bits.read(8);
      if (align) bits.align();
      bits.pos += count * 8;
    } else if (tag === 6) { // fill element: skipped
      let count = bits.read(4);
      if (count === 15) count += bits.read(8) - 1;
      bits.pos += count * 8;
    } else if (tag === 7) { // end of frame
      bits.align();
      return samples;
    } else throw new Error(`ALAC element ${tag} is not supported`);
    if (bits.pos > bits.b.length * 8) throw new Error('ALAC data is damaged');
  }
}

/**
 * ALAC in an MP4 file (.m4a) to WAV. `input` is the whole file. Stereo and mono, 16 to 32-bit.
 * `progress(fraction)` is called now and then; between calls the page gets a moment to breathe.
 */
export async function alacToWav(input, progress) {
  const b = new Uint8Array(input);
  let moov = null;
  for (const box of boxes(b, 0, b.length)) if (box.type === 'moov') moov = box;
  const track = moov && alacTrack(b, moov);
  if (!track) throw new Error('Not an ALAC file');
  const { cfg, frames } = track;
  if (cfg.numChannels < 1 || cfg.numChannels > 2) throw new Error('ALAC files with more than two channels are not supported');
  if (![16, 20, 24, 32].includes(cfg.bitDepth)) throw new Error(`${cfg.bitDepth}-bit ALAC is not supported`);
  const bytes = cfg.bitDepth === 16 ? 2 : cfg.bitDepth === 32 ? 4 : 3;
  if (frames.length * cfg.frameLength * cfg.numChannels * bytes > MAX_WAV) throw new Error('This file is too long to convert');
  const st = { predictor: new Int32Array(cfg.frameLength), mix: [new Int32Array(cfg.frameLength), new Int32Array(cfg.frameLength)],
    low: new Uint16Array(cfg.frameLength * 2) };
  const frame = new Int32Array(cfg.frameLength * cfg.numChannels);
  const chunks = [];
  let total = 0;
  for (let f = 0; f < frames.length; f++) {
    const [at, size] = frames[f];
    const samples = decodeFrame(new Bits(b.subarray(at, at + size)), cfg, st, frame);
    const n = samples * cfg.numChannels, pcm = new Uint8Array(n * bytes);
    for (let i = 0, o = 0; i < n; i++) {
      let s = frame[i];
      if (cfg.bitDepth === 20) s <<= 4;
      pcm[o++] = s & 255; pcm[o++] = (s >> 8) & 255;
      if (bytes > 2) pcm[o++] = (s >> 16) & 255;
      if (bytes > 3) pcm[o++] = (s >> 24) & 255;
    }
    chunks.push(pcm);
    total += pcm.length;
    if (f % 48 === 47) { progress?.(f / frames.length); await new Promise((r) => setTimeout(r, 0)); }
  }
  return new Blob([wavHeader(cfg.sampleRate, cfg.numChannels, bytes, total), ...chunks], { type: 'audio/wav' });
}

/** Whole file in, playable WAV out. `kind` is 'ALAC' or 'AIFF'. */
export const convertToWav = (input, kind, progress) => (kind === 'AIFF' ? aiffToWav(input) : alacToWav(input, progress));
