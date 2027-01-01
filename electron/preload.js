// The only bridge between the page and the system: read-only wallpaper and music lookup.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mousikiDesktop', {
  wallpaper: () => ipcRenderer.invoke('wallpaper'),
  scanMusic: () => ipcRenderer.invoke('scan-music'),
  chooseMusicFolders: () => ipcRenderer.invoke('choose-music-folders'),
});
