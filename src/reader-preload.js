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
  setFlow: (kind, flow) => ipcRenderer.send('reader:flow', { kind, flow }),
  identify: (info) => ipcRenderer.invoke('reader:identify', info),
  savePlace: (place) => ipcRenderer.send('reader:place', place),
  setImage: (id, kind) => ipcRenderer.send('reader:image', { id, kind }),
  openIn: () => ipcRenderer.invoke('reader:open-in'),
  // More, with whatever the bar had no room for; a choice there comes back as a pick.
  menu: (extra) => ipcRenderer.send('reader:menu', extra),
  onPick: (handler) => ipcRenderer.on('reader:pick', (_e, pick) => handler(pick)),
  windowControl: (action) => ipcRenderer.send('reader:window', action),
  onMaximized: (handler) => ipcRenderer.on('reader:maximized', (_e, maximized) => handler(maximized)),
  // A PDF dropped on the reader opens in a window of its own.
  openDropped: (file) => ipcRenderer.send('reader:open-path', webUtils.getPathForFile(file)),
  openLink: (url) => ipcRenderer.send('reader:open-path', url),
  setMarks: (marks) => ipcRenderer.send('reader:marks', marks),
  // The commonplace book: a passage back in its own document, at its place.
  openMark: (target) => ipcRenderer.send('reader:open-mark', target),
  onGoto: (handler) => ipcRenderer.on('reader:goto', (_e, goto) => handler(goto)),
  search: (text) => ipcRenderer.send('reader:search', text),
  // Ask the page: a word's meanings, and the dictionary fetched once, with its progress.
  define: (word) => ipcRenderer.invoke('reader:define', word),
  getDictionary: (onProgress) => {
    const listener = (_e, status) => { if (onProgress) onProgress(status); };
    ipcRenderer.on('reader:dictionary', listener);
    return ipcRenderer.invoke('reader:get-dictionary').finally(() => ipcRenderer.removeListener('reader:dictionary', listener));
  },
  screenOff: () => ipcRenderer.invoke('reader:screen-off'),
  // A night PDF: More asks for one, and the finished bytes go to a file.
  onExport: (handler) => ipcRenderer.on('reader:export', () => handler()),
  saveExport: (bytes, name) => ipcRenderer.invoke('reader:save-export', { bytes, name }),
});

// Reading aloud: sentences go to main, which speaks them through OmniVoice and
// sends back each piece of audio with the words it says.
contextBridge.exposeInMainWorld('speech', {
  available: () => ipcRenderer.invoke('speech:available'),
  warm: (start = false) => ipcRenderer.send('speech:warm', start),
  start: (id, text, speed) => ipcRenderer.send('speech:start', { id, text, speed }),
  more: (id, text) => ipcRenderer.send('speech:more', { id, text }),
  end: (id) => ipcRenderer.send('speech:more', { id, end: true }),
  stop: (id) => ipcRenderer.send('speech:stop', { id }),
  setSpeed: (speed) => ipcRenderer.send('speech:speed', speed),
  onStatus: (handler) => ipcRenderer.on('speech:status', (_e, m) => handler(m)),
  onPiece: (handler) => ipcRenderer.on('speech:piece', (_e, m) => handler(m)),
  onDone: (handler) => ipcRenderer.on('speech:done', (_e, m) => handler(m)),
  onError: (handler) => ipcRenderer.on('speech:error', (_e, m) => handler(m)),
});
