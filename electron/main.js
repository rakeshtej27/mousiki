const { app, BrowserWindow, Menu, protocol, net, shell, screen, session, ipcMain, dialog } = require('electron');
const readWallpaper = require('./wallpaper');
const library = require('./library');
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
const musicFoldersFile = () => path.join(app.getPath('userData'), 'music-folders.json');
function extraMusicFolders() {
  try {
    const folders = JSON.parse(fs.readFileSync(musicFoldersFile(), 'utf8'));
    return Array.isArray(folders) ? folders.filter((folder) => {
      if (typeof folder !== 'string') return false;
      try { return fs.statSync(folder).isDirectory(); } catch { return false; }
    }) : [];
  } catch { return []; }
}
function saveExtraMusicFolders(folders) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(musicFoldersFile(), JSON.stringify(folders));
}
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
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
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
      const file = path.normalize(path.join(WWW, decodeURIComponent(pathname)));
      if (!file.startsWith(WWW + path.sep)) return new Response('Forbidden', { status: 403 });
      return net.fetch(pathToFileURL(file).toString());
    });
    ipcMain.handle('wallpaper', (event) => (event.senderFrame?.url.startsWith('app://mousiki/') ? readWallpaper() : null));
    ipcMain.handle('scan-music', (event) => {
      if (!event.senderFrame?.url.startsWith('app://mousiki/')) return [];
      const roots = [app.getPath('music'), ...extraMusicFolders()].filter((folder) => {
        try { return fs.statSync(folder).isDirectory(); } catch { return false; }
      });
      return library.scan(roots);
    });
    ipcMain.handle('choose-music-folders', async (event) => {
      if (!event.senderFrame?.url.startsWith('app://mousiki/')) return { canceled: true, folders: [] };
      const current = extraMusicFolders();
      const result = await dialog.showOpenDialog(win, {
        title: 'Add folders to your music library',
        defaultPath: current[current.length - 1] || app.getPath('music'),
        properties: ['openDirectory', 'multiSelections'],
      });
      if (result.canceled) return { canceled: true, folders: current };
      const folders = [...new Set([...current, ...result.filePaths])];
      saveExtraMusicFolders(folders);
      return { canceled: false, folders };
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
    session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'persistent-storage' || permission === 'fullscreen'));
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
