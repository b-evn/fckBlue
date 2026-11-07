const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('reader', {
  onDocument: (handler) => {
    ipcRenderer.on('reader:document', (_e, doc) => handler(doc));
    ipcRenderer.send('reader:ready');
  },
  onNight: (handler) => ipcRenderer.on('reader:night', (_e, night) => handler(night)),
  onNotice: (handler) => ipcRenderer.on('reader:notice', (_e, text) => handler(text)),
  onInk: (handler) => ipcRenderer.on('reader:ink', (_e, ink) => handler(ink)),
  setInk: (ink) => ipcRenderer.send('reader:ink', ink),
  identify: (info) => ipcRenderer.invoke('reader:identify', info),
  savePlace: (place) => ipcRenderer.send('reader:place', place),
  setImage: (id, kind) => ipcRenderer.send('reader:image', { id, kind }),
  openIn: () => ipcRenderer.invoke('reader:open-in'),
  menu: () => ipcRenderer.send('reader:menu'),
  windowControl: (action) => ipcRenderer.send('reader:window', action),
  onMaximized: (handler) => ipcRenderer.on('reader:maximized', (_e, maximized) => handler(maximized)),
  // A PDF dropped on the reader opens in a window of its own.
  openDropped: (file) => ipcRenderer.send('reader:open-path', webUtils.getPathForFile(file)),
  openLink: (url) => ipcRenderer.send('reader:open-path', url),
  setMarks: (marks) => ipcRenderer.send('reader:marks', marks),
  search: (text) => ipcRenderer.send('reader:search', text),
});

