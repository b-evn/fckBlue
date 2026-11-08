const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('osd', {
  onShow: (handler) => ipcRenderer.on('osd:show', (_e, shown) => handler(shown)),
  onWritten: (handler) => ipcRenderer.on('osd:written', (_e, answers) => handler(answers)),
  // Pip has left the screen; the window can go.
  gone: () => ipcRenderer.send('osd:gone'),
});
