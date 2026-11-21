const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('fckBlue', {
  getState: () => ipcRenderer.invoke('state:get'),
  setMode: (mode, intensity) => ipcRenderer.invoke('mode:set', { mode, intensity }),
  nextMode: () => ipcRenderer.invoke('mode:next'),
  setNightAppearance: (on) => ipcRenderer.invoke('appearance:set', on),
  allowNightAppearance: () => ipcRenderer.invoke('appearance:allow'),
  setWhiteCap: (on) => ipcRenderer.invoke('whitecap:set', on),
  setSchedule: (patch) => ipcRenderer.invoke('schedule:set', patch),
  setBrightness: (key, value) => ipcRenderer.invoke('brightness:set', { key, value }),
  linkDisplays: (on) => ipcRenderer.invoke('brightness:link', on),
  resetBrightness: () => ipcRenderer.invoke('brightness:reset'),
  setStartup: (patch) => ipcRenderer.invoke('startup:set', patch),
  setTheme: (theme) => ipcRenderer.invoke('theme:set', theme),
  onState: (handler) => ipcRenderer.on('state:changed', (_e, state) => handler(state)),
  hide: () => ipcRenderer.send('window:hide'),
  minimize: () => ipcRenderer.send('window:minimize'),
  quit: () => ipcRenderer.send('app:quit'),
  // A PDF or a link dropped on the window, Pip included, opens in the reader.
  readDropped: (file) => ipcRenderer.send('reader:open-path', webUtils.getPathForFile(file)),
  readLink: (url) => ipcRenderer.send('reader:open-path', url),
  onPanel: (handler) => ipcRenderer.on('panel:show', (_e, name) => handler(name)),
  reading: {
    open: (key) => ipcRenderer.send('reading:open', key),
    choose: () => ipcRenderer.send('reading:choose'),
    // Forgetting answers with what it forgot, so it can be put back.
    forget: (key) => ipcRenderer.invoke('reading:forget', key),
    forgetAll: () => ipcRenderer.invoke('reading:forget'),
    restore: (entries) => ipcRenderer.send('reading:restore', entries),
    setInk: (ink) => ipcRenderer.send('reading:ink', ink),
    makeDefault: () => ipcRenderer.invoke('reading:default'),
  },
  phone: {
    set: (on) => ipcRenderer.send('phone:set', on),
    forget: (id) => ipcRenderer.send('phone:forget', id),
    refresh: () => ipcRenderer.invoke('phone:refresh'),
  },
  archive: {
    search: (q) => ipcRenderer.invoke('archive:search', q),
    open: (id, want) => ipcRenderer.invoke('archive:open', { id, want }),
  },
});
