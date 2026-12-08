// Minimal tag reader: ID3v2.3/2.4 (MP3), FLAC and MP4/M4A. Returns {title, artist, album, picture}.
const td = (label) => new TextDecoder(label);
const MAX_TAG = 12 * 1024 * 1024;

const read = async (file, start, len) => new Uint8Array(await file.slice(start, start + len).arrayBuffer());
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const syncsafe = (b, o) => (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
const picture = (data, type) => ({ data, type: /^image\/(png|jpe?g|webp|gif)$/i.test(type) ? type : 'image/jpeg' });

function id3Text(frame) {
  const enc = frame[0];
  const label = enc === 0 ? 'windows-1252' : enc === 1 ? 'utf-16' : enc === 2 ? 'utf-16be' : 'utf-8';
  return td(label).decode(frame.subarray(1)).split('\0')[0].trim();
}

function id3Picture(f) {
  const enc = f[0];
  let p = 1;
  while (p < f.length && f[p]) p++;
  const mime = ascii(f, 1, p - 1);
  p += 2; // NUL + picture type
  if (enc === 1 || enc === 2) {
    while (p + 1 < f.length && (f[p] || f[p + 1])) p += 2;
    p += 2;
  } else {
    while (p < f.length && f[p]) p++;
    p += 1;
  }
  return picture(f.slice(p), mime);
}

async function readId3(file, head) {
  const version = head[3];
  if (version < 3) return {};
  const size = Math.min(syncsafe(head, 6), MAX_TAG);
  const b = await read(file, 10, size);
  const out = {};
  let o = 0;
  if (head[5] & 0x40) o = version === 4 ? syncsafe(b, 0) : be32(b, 0) + 4;
  const keys = { TIT2: 'title', TPE1: 'artist', TALB: 'album' };
  while (o + 10 <= b.length) {
    const id = ascii(b, o, 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const len = version === 4 ? syncsafe(b, o + 4) : be32(b, o + 4);
    if (len <= 0 || o + 10 + len > b.length) break;
    const frame = b.subarray(o + 10, o + 10 + len);
    if (keys[id]) out[keys[id]] = id3Text(frame);
    else if (id === 'APIC' && !out.picture) out.picture = id3Picture(frame);
    o += 10 + len;
  }
  return out;
}

async function readFlac(file) {
  const out = {};
  let o = 4;
  for (let i = 0; i < 64; i++) {
    const h = await read(file, o, 4);
    if (h.length < 4) break;
    const type = h[0] & 0x7f, len = (h[1] << 16) | (h[2] << 8) | h[3];
    if ((type === 4 || type === 6) && len <= MAX_TAG) {
      const b = await read(file, o + 4, len);
      if (type === 4) {
        let p = 4 + le32(b, 0);
        const count = le32(b, p);
        p += 4;
        for (let n = 0; n < count && p + 4 <= b.length; n++) {
          const l = le32(b, p);
          const [k, ...v] = td('utf-8').decode(b.subarray(p + 4, p + 4 + l)).split('=');
          const key = k.toLowerCase();
          if (['title', 'artist', 'album'].includes(key) && !out[key]) out[key] = v.join('=');
          p += 4 + l;
        }
      } else {
        let p = 4;
        const ml = be32(b, p);
        const mime = ascii(b, p + 4, ml);
        p += 4 + ml;
        p += 4 + be32(b, p) + 16;
        out.picture = picture(b.slice(p + 4, p + 4 + be32(b, p)), mime);
      }
    }
    o += 4 + len;
    if (h[0] & 0x80) break;
  }
  return out;
}

async function findAtom(file, start, end, name) {
  let o = start;
  while (o + 8 <= end) {
    const h = await read(file, o, 16);
    let size = be32(h, 0), header = 8;
    if (size === 1) { size = be32(h, 8) * 2 ** 32 + be32(h, 12); header = 16; }
    if (size === 0) size = end - o;
    if (size < header) return null;
    if (ascii(h, 4, 4) === name) return { start: o + header, end: o + size };
    o += size;
  }
  return null;
}

async function readMp4(file) {
  let box = { start: 0, end: file.size };
  for (const name of ['moov', 'udta', 'meta', 'ilst']) {
    box = await findAtom(file, box.start, box.end, name);
    if (!box) return {};
    if (name === 'meta') box.start += 4;
  }
  if (box.end - box.start > MAX_TAG) return {};
  const b = await read(file, box.start, box.end - box.start);
  const keys = { '©nam': 'title', '©ART': 'artist', '©alb': 'album' };
  const out = {};
  for (let o = 0; o + 24 <= b.length;) {
    const size = be32(b, o);
    if (size < 8) break;
    const name = ascii(b, o + 4, 4);
    if (size >= 24 && ascii(b, o + 12, 4) === 'data') {
      const flags = be32(b, o + 16), data = b.slice(o + 24, o + size);
      if (keys[name]) out[keys[name]] = td('utf-8').decode(data);
      else if (name === 'covr') out.picture = picture(data, flags === 14 ? 'image/png' : 'image/jpeg');
    }
    o += size;
  }
  return out;
}

export async function readTags(file) {
  try {
    const head = await read(file, 0, 12);
    if (ascii(head, 0, 3) === 'ID3') return await readId3(file, head);
    if (ascii(head, 0, 4) === 'fLaC') return await readFlac(file);
    if (ascii(head, 4, 4) === 'ftyp') return await readMp4(file);
  } catch (e) {
    console.warn('Could not read tags', file.name, e);
  }
  return {};
}
