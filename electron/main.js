const { app, BrowserWindow, Menu, protocol, net, shell, screen, session, ipcMain } = require('electron');
const readWallpaper = require('./wallpaper');
const library = require('./library');
const desktopPlayer = require('./desktop-player');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const WWW = path.join(__dirname, '..', 'www');
let win;

// The app name has an accent, which makes an invalid User-Agent header for some radio servers.
app.userAgentFallback = app.userAgentFallback.replace(/mousik\S*\/(\S+)/, 'mousiki/$1');

// A real origin (instead of file://) so modules, storage and fetch behave as on the web.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const stateFile = () => path.join(app.getPath('userData'), 'window.json');
function savedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    // Ignore a position on a monitor that is no longer connected.
    const visible = screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80);
    return visible ? b : {};
  } catch { return {}; }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 760, ...savedBounds(), minWidth: 360, minHeight: 480,
    backgroundColor: '#050b08', title: 'mousikí', show: false,
    icon: path.join(WWW, 'icons', 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  desktopPlayer.attach(win);
  win.once('ready-to-show', () => win.show());
  win.on('close', () => { try { fs.writeFileSync(stateFile(), JSON.stringify(win.getNormalBounds())); } catch { /* not critical */ } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https:')) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); } });
  win.loadURL('app://mousiki/index.html');
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
  app.whenReady().then(() => {
    protocol.handle('app', (request) => {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith('/_music/')) return library.serve(pathname.slice('/_music/'.length), request);
      // The mini player's own files live beside this one; serving them from the same origin lets it show cover art.
      const [root, name] = pathname.startsWith('/_mini/') ? [path.join(__dirname, 'mini'), pathname.slice('/_mini/'.length)] : [WWW, pathname];
      const file = path.normalize(path.join(root, decodeURIComponent(name)));
      if (!file.startsWith(root + path.sep)) return new Response('Forbidden', { status: 403 });
      return net.fetch(pathToFileURL(file).toString());
    });
    ipcMain.handle('wallpaper', (event) => (event.senderFrame?.url.startsWith('app://mousiki/') ? readWallpaper() : null));
    const indexFile = path.join(app.getPath('userData'), 'scan-index.json');
    try { library.restore(JSON.parse(fs.readFileSync(indexFile, 'utf8'))); } catch { /* nothing scanned yet */ }
    ipcMain.handle('scan-music', async (event) => {
      if (!event.senderFrame?.url.startsWith('app://mousiki/')) return [];
      const songs = await library.scanComputer({ music: app.getPath('music'), home: app.getPath('home') });
      try { fs.writeFileSync(indexFile, JSON.stringify(library.index())); } catch { /* the next start scans again */ }
      return songs;
    });
    // Reveals a song in the file manager: a scanned song by its id, an imported one by the path it came from.
    ipcMain.handle('show-file', (event, ref) => {
      if (!event.senderFrame?.url.startsWith('app://mousiki/') || typeof ref !== 'string') return false;
      const file = library.pathOf(ref) || (library.TYPES[path.extname(ref).toLowerCase()] ? ref : '');
      if (!file || !fs.existsSync(file)) return false;
      shell.showItemInFolder(path.normalize(file));
      return true;
    });
    // Many radio stations and playlists do not send CORS headers; without them the page cannot read HLS streams.
    session.defaultSession.webRequest.onHeadersReceived((details, done) => {
      const headers = details.responseHeaders || {};
      const has = (name) => Object.keys(headers).some((k) => k.toLowerCase() === name);
      if (details.url.startsWith('https://') && details.resourceType !== 'mainFrame' && !has('access-control-allow-origin')) {
        headers['Access-Control-Allow-Origin'] = ['*'];
        if (!has('access-control-allow-headers')) headers['Access-Control-Allow-Headers'] = ['*'];
      }
      done({ responseHeaders: headers });
    });
    session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'persistent-storage' || permission === 'fullscreen' || permission === 'clipboard-sanitized-write'));
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
