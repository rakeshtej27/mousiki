const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mini', {
  send: (name, value) => ipcRenderer.send('mini-command', name, value),
  onState: (fn) => ipcRenderer.on('mini-state', (_event, state) => fn(state)),
  onLyrics: (fn) => ipcRenderer.on('mini-lyrics', (_event, words) => fn(words)),
  onHover: (fn) => ipcRenderer.on('mini-hover', (_event, over) => fn(over)),
});
