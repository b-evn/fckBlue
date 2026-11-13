// The hidden page that finds the article in a web page: it is handed the page
// as text and hands back what it found. See article.js.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('articles', {
  onRequest: (handler) => {
    ipcRenderer.on('article:extract', (_e, request) => handler(request));
    ipcRenderer.send('article:ready');
  },
  reply: (id, result) => ipcRenderer.send('article:done', { id, result }),
});
