import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fromAndroid } from '../www/js/device.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatTime, parseLrc, shuffled, nameFromFile, cleanQuery, clampMinutes, formatMinutes, fadeFactor } from '../www/js/util.js';
import { readTags } from '../www/js/tags.js';
import { swipeAction } from '../www/js/swipe.js';
import { parseQuality, describe as describeQuality, isLossless, qualityText, probe } from '../www/js/quality.js';
import { alacToWav, aiffToWav, sniffAlac } from '../www/js/convert.js';
import { archiveTracksFrom } from '../www/js/sources.js';
import { paletteFrom, seedFromPixels, contrast } from '../www/js/palette.js';

test('formatTime', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(65.9), '1:05');
  assert.equal(formatTime(3725), '1:02:05');
  assert.equal(formatTime(Infinity), '0:00');
});
test('parseLrc sorts lines and handles repeated stamps', () => {
  assert.deepEqual(parseLrc('[ar:x]\n[00:10.50]b\n[00:01.00][00:20.00]a'), [{ time: 1, text: 'a' }, { time: 10.5, text: 'b' }, { time: 20, text: 'a' }]);
});
test('shuffled keeps every item and starts with the chosen one', () => {
  const a = shuffled(20, 7);
  assert.equal(a[0], 7);
  assert.equal(new Set(a).size, 20);
});
test('nameFromFile', () => {
  assert.deepEqual(nameFromFile('03 - Nina_Band - Blue Sky.mp3'), { artist: 'Nina Band', title: 'Blue Sky' });
  assert.deepEqual(nameFromFile('song.flac'), { artist: '', title: 'song' });
});
test('cleanQuery removes search syntax', () => {
  assert.equal(cleanQuery('rock) OR mediatype:(movies'), 'rock mediatype movies');
});

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
for (const [ext, extra] of [['mp3', ['-id3v2_version', '3']], ['mp3', ['-id3v2_version', '4']], ['flac', []], ['m4a', []]]) {
  test(`reads tags and cover from ${ext} ${extra[1] || ''}`, { skip: !hasFfmpeg }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mk-'));
    const cover = join(dir, 'c.png'), out = join(dir, `t.${ext}`);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=green:s=64x64', '-frames:v', '1', cover]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', '-i', cover, '-map', '0:a', '-map', '1:v', '-c:v', 'copy', '-disposition:v', 'attached_pic',
      '-metadata', 'title=Τίτλος', '-metadata', 'artist=Artist', '-metadata', 'album=Album', ...extra, out]);
    const data = readFileSync(out);
    const file = new Blob([data]);
    const tags = await readTags(file);
    assert.equal(tags.title, 'Τίτλος');
    assert.equal(tags.artist, 'Artist');
    assert.equal(tags.album, 'Album');
    assert.ok(tags.picture?.data.length > 20);
  });
}
test('garbage input does not throw', async () => {
  assert.deepEqual(await readTags(new Blob([new Uint8Array([73, 68, 51, 4, 0, 0, 127, 127, 127, 127, 1, 2])])), {});
});

test('wallpaper palette stays readable for extreme colors', () => {
  for (const seed of ['#000000', '#ffffff', '#808080', '#ff0000', '#ffff00', '#0000ff', '#00ff00', '#2a0a30']) {
    const p = paletteFrom(seed);
    assert.ok(contrast(p['--text'], p['--lift']) >= 7, `text on ${seed}`);
    assert.ok(contrast(p['--muted'], p['--lift']) >= 4.5, `muted on ${seed}`);
    assert.ok(contrast(p['--accent'], p['--lift']) >= 4.5, `accent on ${seed}`);
    assert.ok(contrast(p['--on-accent'], p['--accent']) >= 4.5, `button text on ${seed}`);
  }
});
test('seedFromPixels prefers the colorful part and survives grey images', () => {
  const px = new Uint8ClampedArray([...Array(90).fill([120, 120, 120, 255]).flat(), ...Array(10).fill([30, 90, 200, 255]).flat()]);
  assert.equal(seedFromPixels(px), '#1e5ac8');
  assert.equal(seedFromPixels(new Uint8ClampedArray([10, 10, 10, 255])), '#808080');
});

test('sleep timer limits, labels and fade', () => {
  assert.equal(clampMinutes(200), 200);
  assert.equal(clampMinutes(9999), 720);
  assert.equal(clampMinutes(-5), 0);
  assert.equal(clampMinutes('abc'), 0);
  assert.equal(formatMinutes(240), '4 h');
  assert.equal(formatMinutes(195), '3 h 15 min');
  assert.equal(formatMinutes(0), '0 min');
  assert.equal(fadeFactor(60000), 1);
  assert.equal(fadeFactor(15000), 0.5);
  assert.equal(fadeFactor(0), 0);
});

test('swipe detection ignores taps, scrolling and slow drags', () => {
  assert.equal(swipeAction(-120, 10, 200), 'next');
  assert.equal(swipeAction(120, -10, 200), 'prev');
  assert.equal(swipeAction(30, 0, 100), null);
  assert.equal(swipeAction(-90, 80, 200), null);
  assert.equal(swipeAction(-200, 0, 1500), null);
});

test('Android songs become playable local tracks', () => {
  const t = fromAndroid({ id: 7, uri: 'content://media/external/audio/media/7', title: 'Song', artist: '<unknown>', album: 'A', albumId: 3, name: 'x - y.mp3', size: 10, added: 5 }, (u) => `app:${u}`);
  assert.equal(t.id, 'local:device:7');
  assert.equal(t.type, 'local');
  assert.equal(t.src, 'app:content://media/external/audio/media/7');
  assert.equal(t.uri, 'content://media/external/audio/media/7');
  assert.equal(t.albumId, 3);
  assert.equal(t.art, '');
  assert.equal(t.artist, 'x');
  assert.equal(t.file, 'x - y.mp3:10');
});

test('desktop scan finds music and serves byte ranges only for scanned files', async () => {
  const library = createRequire(import.meta.url)('../scripts/local-library.js');
  const dir = mkdtempSync(join(tmpdir(), 'mk-music-'));
  mkdirSync(join(dir, 'album'));
  const bytes = Buffer.alloc(40000, 1);
  bytes.writeUInt32BE(0x01020304, 100);
  writeFileSync(join(dir, 'album', 'one.MP3'), bytes);
  writeFileSync(join(dir, 'notes.txt'), bytes);
  writeFileSync(join(dir, 'tiny.mp3'), 'x');
  const found = await library.scan(dir);
  assert.deepEqual(found.map((f) => f.name), ['one.MP3']);
  const ask = (range) => library.serve(found[0].id, new Request('http://x/', range ? { headers: { range } } : {}));
  const part = await ask('bytes=100-103');
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 100-103/40000');
  assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], [1, 2, 3, 4]);
  assert.equal((await (await ask()).arrayBuffer()).byteLength, 40000);
  assert.equal((await ask('bytes=-10')).headers.get('content-range'), 'bytes 39990-39999/40000');
  assert.equal((await ask('bytes=50000-')).status, 416);
  assert.equal((await library.serve('../../etc/passwd', new Request('http://x/'))).status, 404);
});

// ---- lossless audio ----
const flacHeader = (rate, channels, bits) => {
  const b = new Uint8Array(42);
  b.set([0x66, 0x4c, 0x61, 0x43, 0x00, 0x00, 0x00, 0x22]);
  b[18] = rate >> 12; b[19] = (rate >> 4) & 255; b[20] = ((rate & 15) << 4) | ((channels - 1) << 1) | ((bits - 1) >> 4); b[21] = ((bits - 1) & 15) << 4;
  return b;
};
const wavHeader = (rate, channels, bits, tag = 1, junk = 0) => {
  const b = new Uint8Array(12 + (junk ? 8 + junk : 0) + 24);
  const dv = new DataView(b.buffer);
  b.set([0x52, 0x49, 0x46, 0x46], 0); b.set([0x57, 0x41, 0x56, 0x45], 8);
  let o = 12;
  if (junk) { b.set([0x4a, 0x55, 0x4e, 0x4b], o); dv.setUint32(o + 4, junk, true); o += 8 + junk; }
  b.set([0x66, 0x6d, 0x74, 0x20], o); dv.setUint32(o + 4, 16, true);
  dv.setUint16(o + 8, tag, true); dv.setUint16(o + 10, channels, true); dv.setUint32(o + 12, rate, true); dv.setUint16(o + 22, bits, true);
  return b;
};

test('FLAC header gives sample rate, bit depth and channels', () => {
  assert.deepEqual(parseQuality(flacHeader(96000, 2, 24)), { codec: 'FLAC', rate: 96000, bits: 24, channels: 2 });
  assert.equal(describeQuality(parseQuality(flacHeader(44100, 2, 16))), 'FLAC · 16-bit / 44.1 kHz');
  assert.equal(describeQuality(parseQuality(flacHeader(192000, 6, 24))), 'FLAC · 24-bit / 192 kHz · 6 channels');
});

test('WAV header is found even after a JUNK chunk', () => {
  assert.equal(describeQuality(parseQuality(wavHeader(48000, 2, 24))), 'WAV · 24-bit / 48 kHz');
  assert.equal(describeQuality(parseQuality(wavHeader(44100, 1, 16, 1, 28))), 'WAV · 16-bit / 44.1 kHz · mono');
  assert.equal(describeQuality(parseQuality(wavHeader(96000, 2, 32, 3))), 'WAV · 32-bit float / 96 kHz');
});

test('anything else is not read as lossless', () => {
  assert.equal(parseQuality(new Uint8Array(64)), null);
  assert.equal(parseQuality(new TextEncoder().encode('ID3 this is an mp3 header and nothing else here')), null);
  assert.equal(parseQuality(flacHeader(0, 2, 16)), null);
});

test('lossless songs are recognised by their file name, radio never is', () => {
  assert.ok(isLossless({ id: 'local:Song.FLAC:123' }));
  assert.ok(isLossless({ file: 'a b.wav:99', device: true }));
  assert.ok(isLossless({ url: 'https://archive.org/download/x/01.flac' }));
  assert.ok(!isLossless({ id: 'local:Song.mp3:123' }));
  assert.ok(!isLossless({ type: 'radio', url: 'https://x/stream.flac' }));
  assert.equal(qualityText({ id: 'local:a.flac:1' }), 'FLAC');
  assert.equal(qualityText({ id: 'local:a.flac:1', quality: { codec: 'FLAC', rate: 48000, bits: 24, channels: 2 } }), 'FLAC · 24-bit / 48 kHz');
  assert.equal(qualityText({ id: 'local:a.mp3:1' }), '');
});

test('probe reads only the start of a file on the phone', async () => {
  const bytes = flacHeader(88200, 2, 24);
  let asked;
  const fetcher = async (url, init) => { asked = init.headers.Range; return new Response(new Blob([bytes, new Uint8Array(100000)])); };
  const q = await probe({ id: 'local:device:1', file: 'x.flac:5', src: 'http://localhost/x' }, fetcher);
  assert.equal(describeQuality(q), 'FLAC · 24-bit / 88.2 kHz');
  assert.equal(asked, 'bytes=0-4095');
  assert.equal(await probe({ id: 'local:device:2', file: 'x.mp3:5', src: 'http://localhost/x' }, async () => { throw new Error('not asked'); }), null);
});

test('Internet Archive: lossless only when asked, and only when the item has FLAC', () => {
  const item = { identifier: 'live', title: 'Live', artist: 'Band', art: '' };
  const data = { files: [{ name: '02.mp3' }, { name: '01.mp3' }, { name: '01.flac' }, { name: '02.flac' }, { name: '03.flac', private: 'true' }] };
  assert.deepEqual(archiveTracksFrom(item, data).map((t) => t.url.split('/').pop()), ['01.mp3', '02.mp3']);
  assert.deepEqual(archiveTracksFrom(item, data, { lossless: true }).map((t) => t.url.split('/').pop()), ['01.flac', '02.flac']);
  assert.deepEqual(archiveTracksFrom(item, { files: [{ name: 'a.mp3' }] }, { lossless: true }).map((t) => t.url.split('/').pop()), ['a.mp3']);
});

// ---- ALAC and AIFF conversion: checked sample for sample against ffmpeg's own decoding of the same files ----
const dir = mkdtempSync(join(tmpdir(), 'mousiki-conv-'));
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);
const pcmOf = (wav) => { const b = Buffer.from(wav); for (let o = 12; o + 8 <= b.length;) { const id = b.toString('ascii', o, o + 4), n = b.readUInt32LE(o + 4); if (id === 'data') return b.subarray(o + 8, o + 8 + n); o += 8 + n + (n & 1); } };
const fileLike = (buf) => ({ size: buf.length, name: 'x.m4a', slice: (a, b) => new Blob([buf.subarray(a, b)]) });
const noise = (rate, ch, colour = 'white') => ['-f', 'lavfi', '-i', `anoisesrc=d=2:r=${rate}:c=${colour}:a=${colour === 'white' ? 0.9 : 0.3}`, '-ac', String(ch)];

// White noise makes ffmpeg store raw ("escape") frames; pink noise makes it use the compressed path, so both are covered.
for (const [name, rate, ch, fmt, bits, colour] of [['16-bit stereo', 44100, 2, 's16p', 16, 'pink'], ['24-bit stereo', 96000, 2, 's32p', 24, 'pink'], ['16-bit mono', 48000, 1, 's16p', 16, 'pink'],
  ['24-bit mono', 48000, 1, 's32p', 24, 'pink'], ['24-bit stereo, raw frames', 48000, 2, 's32p', 24, 'white'], ['16-bit mono, raw frames', 44100, 1, 's16p', 16, 'white']]) {
  test(`ALAC ${name} decodes to exactly the samples ffmpeg decodes`, async () => {
    const id = `${bits}${ch}${colour}`, file = join(dir, `a${id}.m4a`);
    ff(...noise(rate, ch, colour), '-ar', String(rate), '-c:a', 'alac', '-sample_fmt', fmt, file);
    ff('-i', file, '-c:a', `pcm_s${bits}le`, join(dir, `a${id}.wav`));
    const mine = pcmOf(await (await alacToWav(readFileSync(file))).arrayBuffer());
    assert.ok(mine.equals(pcmOf(readFileSync(join(dir, `a${id}.wav`)))), 'samples differ');
    const head = Buffer.from(await (await alacToWav(readFileSync(file))).slice(0, 44).arrayBuffer());
    assert.deepEqual([head.readUInt16LE(22), head.readUInt32LE(24), head.readUInt16LE(34)], [ch, rate, bits]);
  });
}

test('ALAC: quality is read from the index box wherever it is, and AAC is not mistaken for it', async () => {
  const early = join(dir, 'early.m4a'), late = join(dir, 'late.m4a'), aac = join(dir, 'aac.m4a');
  ff(...noise(44100, 2), '-c:a', 'alac', '-sample_fmt', 's16p', '-movflags', '+faststart', early);
  ff(...noise(44100, 2), '-c:a', 'alac', '-sample_fmt', 's16p', late);
  ff(...noise(44100, 2), '-c:a', 'aac', aac);
  assert.deepEqual(await sniffAlac(fileLike(readFileSync(early))), { codec: 'ALAC', rate: 44100, bits: 16, channels: 2 });
  assert.deepEqual(await sniffAlac(fileLike(readFileSync(late))), { codec: 'ALAC', rate: 44100, bits: 16, channels: 2 });
  assert.equal(await sniffAlac(fileLike(readFileSync(aac))), null);
  await assert.rejects(alacToWav(readFileSync(aac)), /Not an ALAC file/);
});

test('ALAC: a damaged file fails with an error instead of hanging or crashing', async () => {
  const file = join(dir, 'broken.m4a');
  ff(...noise(44100, 2), '-c:a', 'alac', file);
  const bytes = readFileSync(file);
  const start = bytes.indexOf(Buffer.from('mdat')) + 4;
  for (let i = start; i < start + 4000; i++) bytes[i] = (i * 31) & 255; // scramble the first frames
  await assert.rejects(alacToWav(bytes));
});

for (const [name, codec, bits] of [['16-bit', 'pcm_s16be', 16], ['24-bit', 'pcm_s24be', 24]]) {
  test(`AIFF ${name}: converted to WAV with the same samples and read for its quality`, async () => {
    const file = join(dir, `t${bits}.aiff`), ref = join(dir, `t${bits}.ref.wav`);
    ff(...noise(48000, 2), '-ar', '48000', '-c:a', codec, file);
    ff('-i', file, '-c:a', `pcm_s${bits}le`, ref);
    assert.ok(pcmOf(await aiffToWav(readFileSync(file)).arrayBuffer()).equals(pcmOf(readFileSync(ref))));
    assert.equal(describeQuality(parseQuality(new Uint8Array(readFileSync(file).subarray(0, 4096)))), `AIFF · ${bits}-bit / 48 kHz`);
  });
}

test('ALAC and AIFF count as lossless by name, including a format found by reading the file', () => {
  assert.ok(isLossless({ id: 'local:Song.aiff:5' }) && isLossless({ file: 'x.AIF:9' }));
  assert.ok(isLossless({ id: 'local:Song.m4a:5', format: 'alac' }));
  assert.ok(!isLossless({ id: 'local:Song.m4a:5' }));
  assert.equal(qualityText({ id: 'local:Song.m4a:5', format: 'alac' }), 'ALAC');
});

