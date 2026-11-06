const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('fckBlue', {
  getState: () => ipcRenderer.invoke('state:get'),
  setMode: (mode, intensity) => ipcRenderer.invoke('mode:set', { mode, intensity }),
  setNightAppearance: (on) => ipcRenderer.invoke('appearance:set', on),
  allowNightAppearance: () => ipcRenderer.invoke('appearance:allow'),
  setSchedule: (patch) => ipcRenderer.invoke('schedule:set', patch),
  setBrightness: (key, value) => ipcRenderer.invoke('brightness:set', { key, value }),
  setStartup: (patch) => ipcRenderer.invoke('startup:set', patch),
  setTheme: (theme) => ipcRenderer.invoke('theme:set', theme),
  onState: (handler) => ipcRenderer.on('state:changed', (_e, state) => handler(state)),
  hide: () => ipcRenderer.send('window:hide'),
  minimize: () => ipcRenderer.send('window:minimize'),
  quit: () => ipcRenderer.send('app:quit'),
  // A PDF or a link dropped on the window, Pip included, opens in the reader.
  readDropped: (file) => ipcRenderer.send('reader:open-path', webUtils.getPathForFile(file)),
  readLink: (url) => ipcRenderer.send('reader:open-path', url),
});
