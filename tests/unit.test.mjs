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
  const library = createRequire(import.meta.url)('../electron/library.js');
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
