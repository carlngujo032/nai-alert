const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  onAlert: cb => ipcRenderer.on('alert', (_e, a) => cb(a)),
  ack: () => ipcRenderer.send('ack'),
  saveToken: t => ipcRenderer.send('save-token', t)
});
