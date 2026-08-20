'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bridge', {
  onMenu: (cb) => ipcRenderer.on('menu', (_e, action) => cb(action)),
  onExample: (cb) => ipcRenderer.on('example', (_e, name) => cb(name)),
  saveDialog: (opts) => ipcRenderer.invoke('dialog:save', opts),
  saveBinaryDialog: (opts) => ipcRenderer.invoke('dialog:saveBinary', opts),
  writeFile: (opts) => ipcRenderer.invoke('file:write', opts),
  openDialog: () => ipcRenderer.invoke('dialog:open'),
  platform: process.platform
});
