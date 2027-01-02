// The only bridge between the page and the system: read-only wallpaper and music lookup.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('mousikiDesktop', {
  wallpaper: () => ipcRenderer.invoke('wallpaper'),
  scanMusic: () => ipcRenderer.invoke('scan-music'),
  showFile: (ref) => ipcRenderer.invoke('show-file', ref),
  pathFor: (file) => webUtils.getPathForFile(file),
  // Mini player and taskbar buttons: the page reports what is playing and receives the button presses.
  player: {
    open: () => ipcRenderer.send('mini-open'),
    update: (state) => ipcRenderer.send('player-state', state),
    lyrics: (lyrics) => ipcRenderer.send('player-lyrics', lyrics),
    onCommand: (fn) => ipcRenderer.on('player-command', (_event, name, value) => fn(name, value)),
  },
});
