// The only bridge between the page and the system: read-only wallpaper lookup.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mousikiDesktop', { wallpaper: () => ipcRenderer.invoke('wallpaper') });
