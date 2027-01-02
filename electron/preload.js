// The only bridge between the page and the system: read-only wallpaper and music lookup.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mousikiDesktop', {
  wallpaper: () => ipcRenderer.invoke('wallpaper'),
  scanMusic: () => ipcRenderer.invoke('scan-music'),
  // Mini player and taskbar buttons: the page reports what is playing and receives the button presses.
  player: {
    open: () => ipcRenderer.send('mini-open'),
    update: (state) => ipcRenderer.send('player-state', state),
    onCommand: (fn) => ipcRenderer.on('player-command', (_event, name, value) => fn(name, value)),
  },
});
