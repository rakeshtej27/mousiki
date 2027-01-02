const $ = (id) => document.getElementById(id);
const line = (d) => `<path d="${d}"/>`;
const solid = (d) => `<path class="solid" d="${d}"/>`;
const ICONS = {
  menu: line('M4 8h8M18 8h2M4 16h2M12 16h8M15 5.5v5M9 13.5v5'),
  close: line('M6 6l12 12M18 6L6 18'),
  sound: line('M4 9.5h4l5-4.5v14l-5-4.5H4zM16.5 9a4 4 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11'),
  muted: line('M4 9.5h4l5-4.5v14l-5-4.5H4zM16 9.500l5 5M21 9.500l-5 5'),
  shuffle: line('M3 7h3c5 0 7 10 12 10h3M3 17h3c2 0 3.5-1.5 4.5-3M14 9c1-1.2 2.5-2 4-2h3M18 4l3 3-3 3M18 14l3 3-3 3'),
  repeat: line('M5 11V9a3 3 0 0 1 3-3h11M16 3l3 3-3 3M19 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3'),
  prev: solid('M18 6l-9 6 9 6z') + line('M6 6v12'),
  next: solid('M6 6l9 6-9 6z') + line('M18 6v12'),
  play: solid('M8 5l11 7-11 7z'),
  pause: solid('M7.500 5h3v14h-3zM13.500 5h3v14h-3z'),
  share: line('M8 10H5v10h14V10h-3M12 15V3.5M8 7l4-4 4 4'),
  mic: line('M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6'),
  add: line('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8v8M8 12h8'),
  added: '<circle class="solid" cx="12" cy="12" r="10"/><path d="M7.5 12.500l3 3 6-6.5" style="stroke:#14161c;stroke-width:2.4"/>',
  note: line('M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'),
};
const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
const time = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let art = null, dragging = false, last = { has: false };
const label = (el, text) => { el.title = text; el.setAttribute('aria-label', text); };
// Each button is redrawn only when its picture changes, so a click is never lost to a redraw.
const draw = (id, name) => { const el = $(id); if (el.dataset.icon !== name) { el.dataset.icon = name; el.innerHTML = svg(name); } };

function showArt(src) {
  if (src === art) return;
  art = src;
  const cover = $('cover');
  cover.innerHTML = svg('note');
  $('back').style.backgroundImage = '';
  if (!src) return;
  const img = new Image();
  img.referrerPolicy = 'no-referrer';
  img.alt = '';
  img.onload = () => { if (art === src) { cover.replaceChildren(img); $('back').style.backgroundImage = `url("${src.replace(/["\\\n]/g, encodeURIComponent)}")`; } };
  img.src = src;
}

function showProgress(position, duration) {
  $('elapsed').textContent = time(position);
  $('total').textContent = time(duration);
  $('seek').style.setProperty('--done', `${duration ? (position / duration) * 100 : 0}%`);
}

// ---- Layout: the same buttons arranged for a tall card, a medium strip or a one-line bar ----
let mode = '', over = false, wordsOn = false;
const ORDER = ['mute', 'shuffle', 'prev', 'toggle', 'next', 'repeat', 'share'];
// In the small layouts the favorite, lyrics and menu buttons join the row; this is the order they appear in.
const ROW = ['like', 'mute', 'shuffle', 'prev', 'toggle', 'next', 'repeat', 'lyrics', 'share', 'menu'];
// When there is not room for everything, buttons are kept in this order.
const KEEP = ['toggle', 'next', 'prev', 'lyrics', 'mute', 'like', 'repeat', 'shuffle', 'share', 'menu'];

function arrange() {
  const next = innerHeight >= 200 ? 'card' : innerHeight >= 90 ? 'strip' : 'bar';
  if (next !== mode) {
    mode = next;
    document.body.classList.remove('card', 'strip', 'bar');
    document.body.classList.add(mode);
    const controls = $('controls'), footer = document.querySelector('footer');
    if (mode === 'card') {
      controls.append(...ORDER.map($));
      footer.append($('lyrics'), $('like'));
      document.querySelector('header').prepend($('menu'));
      for (const id of ROW) $(id).hidden = false;
      document.body.append($('volbox'));
    } else {
      controls.append(...ROW.map($));
      $('mute').before($('volbox'));
      $('volbox').style.left = $('volbox').style.top = $('volbox').style.height = '';
    }
    hideVolume();
  }
  if (mode === 'card' && wordsOn === false) $('words').hidden = true;
  if (wordsOn && mode !== 'card') setWords(false);
  fit();
  place();
}

// Decides which buttons fit. A bar at rest shows only play and next, so the song name has the room.
function fit() {
  if (mode === 'card' || !mode) return;
  const h = innerHeight;
  const cover = mode === 'bar' ? Math.min(52, h - 18) : Math.min(150, h - 20, innerWidth * 0.28);
  let room = innerWidth - 22 - cover - 30 - (mode === 'bar' ? 80 : 0);
  const shown = new Set();
  const wanted = mode === 'bar' && !over ? ['toggle', 'next'] : KEEP;
  for (const id of wanted) {
    // The speaker keeps a place for its slider beside it, so nothing moves when the slider appears.
    const width = id === 'toggle' ? 33 : id === 'mute' ? 48 : 29;
    if (room < width && id !== 'toggle') break;
    room -= width;
    shown.add(id);
  }
  for (const id of ROW) $(id).hidden = !shown.has(id);
  $('volbox').hidden = !shown.has('mute');
}

// In the card the controls sit over the middle of the cover, wherever the window size puts it.
const place = () => { const r = $('cover').getBoundingClientRect(); document.body.style.setProperty('--mid', `${r.top + r.height / 2}px`); };
new ResizeObserver(place).observe(document.querySelector('main'));
addEventListener('resize', arrange);

// ---- Volume: hover the speaker for an upright slider, or turn the mouse wheel over it ----
let volumeTimer = 0;
const volumeOpen = () => !$('volbox').hidden && !$('volbox').classList.contains('closed');
function showVolume() {
  clearTimeout(volumeTimer);
  if (volumeOpen() || $('mute').hidden) return;
  const box = $('volbox');
  box.classList.remove('closed');
  if (mode !== 'card') return;
  box.hidden = false;
  box.style.height = '';
  // Upright above the speaker, shortened if needed so it stays clear of the buttons in the top row.
  const r = $('mute').getBoundingClientRect(), top = 38, space = r.top - 4 - top;
  const height = Math.min(118, space);
  box.style.left = `${Math.max(2, r.left + r.width / 2 - 12)}px`;
  if (height >= 70) { box.style.height = `${height}px`; box.style.top = `${r.top - 4 - height}px`; }
  else box.style.top = `${r.bottom + 4}px`;
}
function hideVolume() {
  clearTimeout(volumeTimer);
  $('volbox').classList.add('closed');
  if (mode === 'card') $('volbox').hidden = true;
}
const hideVolumeSoon = () => { clearTimeout(volumeTimer); volumeTimer = setTimeout(hideVolume, 700); };
for (const id of ['mute', 'volbox']) {
  $(id).addEventListener('pointerenter', showVolume);
  $(id).addEventListener('pointerleave', hideVolumeSoon);
  $(id).addEventListener('wheel', (e) => { e.preventDefault(); if (!e.deltaY) return; showVolume(); window.mini.send('volume-step', e.deltaY < 0 ? 0.05 : -0.05); }, { passive: false });
}
$('volume').addEventListener('input', () => window.mini.send('volume', +$('volume').value / 100));

// ---- Lyrics ----
let words = { id: '', message: 'Looking for lyrics…', synced: [], plain: '' }, line_ = -1;
function drawWords() {
  const box = $('words');
  line_ = -1;
  if (words.message) box.replaceChildren(Object.assign(document.createElement('p'), { textContent: words.message }));
  else if (words.synced.length) {
    box.replaceChildren(...words.synced.map((l) => Object.assign(document.createElement('button'), { type: 'button', textContent: l.text || '♪', onclick: () => window.mini.send('seek', l.time) })));
  } else box.replaceChildren(Object.assign(document.createElement('p'), { textContent: words.plain }));
  followWords();
}
function followWords() {
  if (!wordsOn || !words.synced.length) return;
  let i = -1;
  while (i + 1 < words.synced.length && words.synced[i + 1].time <= (last.position || 0) + 0.5) i++;
  if (i === line_) return;
  line_ = i;
  const box = $('words');
  [...box.children].forEach((el, n) => el.classList.toggle('on', n === i));
  const on = box.children[i];
  if (on) box.scrollTop = on.offsetTop - box.offsetTop - box.clientHeight / 2 + on.clientHeight / 2;
}
function setWords(on) {
  wordsOn = on;
  $('words').hidden = !on;
  document.body.classList.toggle('words', on);
  $('lyrics').setAttribute('aria-pressed', String(on));
  label($('lyrics'), on ? 'Hide lyrics' : 'Show lyrics');
  if (on) drawWords();
  window.mini.send('lyrics', on);
}
window.mini.onLyrics((next) => { words = next; if (wordsOn) drawWords(); });

window.mini.onState((s) => {
  last = s;
  for (const [name, value] of Object.entries(s.theme || {})) if (value) document.documentElement.style.setProperty(`--${name}`, value);
  document.body.classList.toggle('idle', !s.has);
  document.body.classList.toggle('live', !!s.live);
  $('title').textContent = s.has ? s.title : 'Nothing playing';
  $('artist').textContent = s.has ? s.artist : 'Choose a song or station';
  showArt(s.art || '');
  draw('toggle', s.playing ? 'pause' : 'play');
  label($('toggle'), s.playing ? 'Pause' : 'Play');
  draw('mute', s.muted ? 'muted' : 'sound');
  if (!volumeDragging) $('volume').value = s.volume ?? 100;
  label($('mute'), s.muted ? 'Unmute' : 'Mute');
  $('shuffle').classList.toggle('on', !!s.shuffle);
  label($('shuffle'), s.shuffle ? 'Shuffle on' : 'Shuffle off');
  $('repeat').classList.toggle('on', s.repeat !== 'off');
  $('repeat').classList.toggle('one', s.repeat === 'one');
  label($('repeat'), `Repeat: ${s.repeat || 'off'}`);
  draw('like', s.liked ? 'added' : 'add');
  $('like').classList.toggle('on', !!s.liked);
  label($('like'), s.liked ? 'Remove favorite' : 'Add favorite');
  for (const id of ['toggle', 'prev', 'next', 'shuffle', 'repeat', 'share', 'like', 'lyrics']) $(id).disabled = !s.has;
  followWords();
  if (!dragging) {
    $('seek').max = s.duration || 0;
    $('seek').value = s.position || 0;
    showProgress(s.position || 0, s.duration || 0);
  }
});
window.mini.onHover((inside) => {
  over = inside;
  document.body.classList.toggle('over', inside);
  if (!inside) { document.activeElement?.blur(); hideVolume(); }
  fit();
});
let volumeDragging = false;
$('volume').addEventListener('pointerdown', () => { volumeDragging = true; });
for (const end of ['pointerup', 'pointercancel']) $('volume').addEventListener(end, () => { volumeDragging = false; });

for (const id of ['menu', 'close', 'mute', 'shuffle', 'prev', 'toggle', 'next', 'repeat', 'share', 'like']) $(id).addEventListener('click', () => window.mini.send(id));
$('lyrics').addEventListener('click', () => setWords(!wordsOn));
for (const [id, name] of [['menu', 'menu'], ['close', 'close'], ['shuffle', 'shuffle'], ['prev', 'prev'], ['next', 'next'], ['repeat', 'repeat'], ['share', 'share'], ['lyrics', 'mic']]) draw(id, name);
$('seek').addEventListener('input', () => { dragging = true; showProgress(+$('seek').value, last.duration || 0); });
$('seek').addEventListener('change', () => { dragging = false; window.mini.send('seek', +$('seek').value); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (wordsOn) setWords(false); else window.mini.send('close'); } });
// Corner grip: the window follows the pointer.
let from = null;
$('resize').addEventListener('pointerdown', (e) => { from = { x: e.screenX, y: e.screenY, w: innerWidth, h: innerHeight }; e.target.setPointerCapture(e.pointerId); });
$('resize').addEventListener('pointermove', (e) => { if (from) window.mini.send('resize', [from.w + e.screenX - from.x, from.h + e.screenY - from.y]); });
for (const end of ['pointerup', 'pointercancel']) $('resize').addEventListener(end, () => { from = null; });
arrange();
showArt('');
draw('toggle', 'play'); draw('mute', 'sound'); draw('like', 'add');
window.mini.send('ready');
