// The pop-out mini player window and the buttons in the Windows taskbar preview.
const { app, BrowserWindow, Menu, ipcMain, nativeImage, screen, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');

const icon = (name) => nativeImage.createFromPath(path.join(__dirname, 'icons', `${name}.png`));

let main = null, mini = null, words = null, beforeLyrics = null, state = { has: false }, thumbKey = '', taskbarReady = false, hoverTimer = null, hovering = false, registered = false;

const send = (name, value) => { if (main && !main.isDestroyed()) main.webContents.send('player-command', name, value); };
const pushMini = () => { if (mini && !mini.isDestroyed()) mini.webContents.send('mini-state', state); };

function updateThumbar() {
  if (process.platform !== 'win32' || !taskbarReady || !main || main.isDestroyed()) return;
  const { has, playing, liked, live } = state;
  const key = [has, playing, liked, live].join();
  if (key === thumbKey) return;
  const button = (name, tooltip, command, value) => ({ tooltip, icon: icon(name), flags: has ? [] : ['disabled'], click: () => send(command, value) });
  const ok = main.setThumbarButtons([
    button(liked ? 'liked' : 'like', liked ? 'Remove favorite' : 'Add favorite', 'like'),
    // The taskbar preview only takes buttons (no slider, no mouse wheel), so volume is a pair of steps.
    button('voldown', 'Volume down', 'volume-step', -0.1),
    button('prev', 'Previous', 'prev'),
    button(playing ? 'pause' : 'play', playing ? 'Pause' : 'Play', 'toggle'),
    button('next', 'Next', 'next'),
    button('volup', 'Volume up', 'volume-step', 0.1),
  ]);
  if (ok) thumbKey = key;
}

const boundsFile = () => path.join(app.getPath('userData'), 'mini.json');
function savedMini() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
    const visible = screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 60 && b.x + b.width > a.x + 60 && b.y >= a.y - 10 && b.y < a.y + a.height - 60);
    if (visible) return b;
  } catch { /* first run */ }
  const area = screen.getDisplayMatching(main.getBounds()).workArea;
  return { width: 320, height: 380, x: area.x + area.width - 344, y: area.y + area.height - 404, onTop: true };
}
function saveMini() {
  if (!mini || mini.isDestroyed()) return;
  try { fs.writeFileSync(boundsFile(), JSON.stringify({ ...mini.getBounds(), onTop: mini.isAlwaysOnTop() })); } catch { /* not critical */ }
}

// Draggable areas of a frameless window swallow mouse events on Windows, so hover is worked out from the pointer.
function watchPointer() {
  clearInterval(hoverTimer);
  hovering = false;
  hoverTimer = setInterval(() => {
    if (!mini || mini.isDestroyed() || !mini.isVisible()) return;
    const p = screen.getCursorScreenPoint(), b = mini.getBounds();
    const now = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    if (now !== hovering) { hovering = now; mini.webContents.send('mini-hover', now); }
  }, 120);
}

function openMini() {
  if (mini && !mini.isDestroyed()) { mini.show(); mini.focus(); return; }
  const { onTop = true, ...bounds } = savedMini();
  mini = new BrowserWindow({
    ...bounds, frame: false, show: false, alwaysOnTop: onTop, skipTaskbar: true,
    maximizable: false, fullscreenable: false, title: 'mousikí mini player',
    // See-through window so the page can draw large round corners. Windows cannot resize such a window by its
    // border, so the page has its own corner grip.
    transparent: true, backgroundColor: '#00000000', resizable: false, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'mini-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const window = mini;
  window.once('ready-to-show', () => { window.show(); watchPointer(); });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (e) => e.preventDefault());
  window.on('close', () => { if (beforeLyrics) fitLyrics(false); saveMini(); send('lyrics', false); });
  window.on('closed', () => { clearInterval(hoverTimer); mini = null; });
  window.loadURL('app://mousiki/_mini/index.html');
}

const SIZE = { minWidth: 280, maxWidth: 900, minHeight: 56, maxHeight: 820 };
const clamp = (v, low, high) => Math.round(Math.min(high, Math.max(low, v)));

// Lyrics need room: a small player grows while they are shown and returns to its size afterwards.
function fitLyrics(on) {
  if (!mini || mini.isDestroyed()) return;
  const b = mini.getBounds();
  if (on) {
    if (b.width >= 320 && b.height >= 380) return;
    beforeLyrics = b;
    const area = screen.getDisplayMatching(b).workArea;
    const width = Math.max(b.width, 320), height = Math.max(b.height, 420);
    mini.setBounds({ width, height, x: clamp(b.x, area.x, area.x + area.width - width), y: clamp(b.y, area.y, area.y + area.height - height) });
  } else if (beforeLyrics) {
    mini.setBounds(beforeLyrics);
    beforeLyrics = null;
  }
}

function showMain() {
  if (!main || main.isDestroyed()) return;
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
}

function register() {
  if (registered) return;
  registered = true;
  const fromMain = (e) => main && !main.isDestroyed() && e.sender === main.webContents;
  const fromMini = (e) => mini && !mini.isDestroyed() && e.sender === mini.webContents;
  ipcMain.on('mini-open', (e) => { if (fromMain(e)) openMini(); });
  ipcMain.on('player-state', (e, next) => { if (fromMain(e) && next) { state = next; updateThumbar(); pushMini(); } });
  ipcMain.on('player-lyrics', (e, next) => { if (fromMain(e) && next) { words = next; if (mini && !mini.isDestroyed()) mini.webContents.send('mini-lyrics', words); } });
  ipcMain.on('mini-command', (e, name, value) => {
    if (!fromMini(e)) return;
    if (name === 'ready') { words = null; pushMini(); }
    else if (name === 'close') mini.close();
    else if (name === 'resize' && Array.isArray(value) && value.every(Number.isFinite)) {
      const { x, y } = mini.getBounds();
      beforeLyrics = null; // a size you chose yourself is kept
      mini.setBounds({ x, y, width: clamp(value[0], SIZE.minWidth, SIZE.maxWidth), height: clamp(value[1], SIZE.minHeight, SIZE.maxHeight) });
    }
    else if (name === 'lyrics') { fitLyrics(!!value); send('lyrics', !!value); }
    else if (name === 'share') clipboard.writeText([state.artist, state.title].filter(Boolean).join(' - '));
    else if (name === 'menu') {
      Menu.buildFromTemplate([
        { label: 'Keep on top', type: 'checkbox', checked: mini.isAlwaysOnTop(), click: (item) => mini?.setAlwaysOnTop(item.checked) },
        { label: 'Show main window', click: showMain },
      ]).popup({ window: mini });
    } else send(name, value);
  });
}

/** Called for every main window that is created. */
function attach(window) {
  main = window;
  thumbKey = '';
  register();
  // Windows creates the taskbar icon a moment after the window appears. Electron never recovers if the buttons
  // are added before that, so nothing is sent until it has had time to exist.
  taskbarReady = false;
  window.once('show', () => setTimeout(() => { taskbarReady = true; thumbKey = ''; updateThumbar(); }, 1500));
  // The app ends when the main window is closed; the mini player must not keep it running.
  window.on('close', () => { if (mini && !mini.isDestroyed()) mini.close(); });
}

module.exports = { attach };
