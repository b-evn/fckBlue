const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trayMenu', {
  onState: (handler) => ipcRenderer.on('traymenu:state', (_e, state) => handler(state)),
  onShown: (handler) => ipcRenderer.on('traymenu:shown', () => handler()),
  // Drawn and measured: main can place it and show it.
  ready: (height) => ipcRenderer.send('traymenu:ready', height),
  // Whether the pointer is over the menu, so the empty part lets clicks through.
  hit: (over) => ipcRenderer.send('traymenu:hit', over),
  act: (name, value) => ipcRenderer.send('traymenu:act', { name, value }),
  close: () => ipcRenderer.send('traymenu:close'),
});
