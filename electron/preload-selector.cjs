'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronSelectStore', (url) => {
  ipcRenderer.send('store-selected', url);
});
