'use strict';

const { ipcRenderer, contextBridge } = require('electron');

// v1.1+: o app abre o próprio site, então a API é a mesma origem (apiBase vazio).
// O campo continua existindo por compatibilidade com o frontend.
contextBridge.exposeInMainWorld('electronAPI', {
  apiBase: '',
  isDesktopApp: true,
  appVersion: (() => { try { return require('./package.json').version; } catch { return null; } })(),
  retryLoad:           (url)          => ipcRenderer.send('retry-load', url),
  // Modo offline (electron/offline.cjs): dados locais em disco + estado da conexão
  offlineStoreGet:     (key)          => ipcRenderer.invoke('offline-store:get', key),
  offlineStoreSet:     (key, value)   => ipcRenderer.invoke('offline-store:set', key, value),
  getConnectivity:     ()             => ipcRenderer.invoke('offline:status'),
  requestProbe:        ()             => ipcRenderer.send('offline:probe'),
  cacheImages:         (urls)         => ipcRenderer.send('offline:cache-images', urls),
  // v1.2+: senha do gerente conferida no computador quando está sem internet
  offlineManagerApprove: (req)        => ipcRenderer.invoke('offline:manager-approve', req),
  onConnectivity:      (cb) => {
    const listener = (_e, status) => { try { cb(status); } catch {} };
    ipcRenderer.on('connectivity', listener);
    return () => ipcRenderer.removeListener('connectivity', listener);
  },
  getPrinters:         ()             => ipcRenderer.invoke('get-printers'),
  getSelectedPrinter:  ()             => ipcRenderer.invoke('get-selected-printer'),
  setPrinter:          (name)         => ipcRenderer.invoke('set-printer', name),
  printHtml:           (html, styles) => ipcRenderer.invoke('print-html', html, styles),
  captureReceiptPng:   (html, styles) => ipcRenderer.invoke('capture-receipt-png', html, styles),
});

// Fallback via window.postMessage (caso contextBridge falhe no app instalado)
window.addEventListener('message', async (event) => {
  if (event.source !== window || !event.data?.__eIPC) return;
  const { id, type, payload } = event.data;
  let result;
  try {
    if (type === 'get-printers')         result = await ipcRenderer.invoke('get-printers');
    else if (type === 'get-selected')    result = await ipcRenderer.invoke('get-selected-printer');
    else if (type === 'set-printer')     result = await ipcRenderer.invoke('set-printer', payload);
    else if (type === 'print-html')      result = await ipcRenderer.invoke('print-html', payload.html, payload.styles);
    else if (type === 'capture-receipt-png') result = await ipcRenderer.invoke('capture-receipt-png', payload.html, payload.styles);
    window.postMessage({ __eIPCResult: true, id, result }, '*');
  } catch (e) {
    window.postMessage({ __eIPCResult: true, id, error: String(e) }, '*');
  }
});

// Injeta override de window.print() no contexto principal da página
const injectPrintOverride = () => {
  const s = document.createElement('script');
  s.textContent = `window.print = () => window.dispatchEvent(new CustomEvent('__electronPrint__'));`;
  document.documentElement.appendChild(s);
  s.remove();
};

window.addEventListener('__electronPrint__', () => ipcRenderer.send('silent-print'));

if (document.readyState !== 'loading') {
  injectPrintOverride();
} else {
  document.addEventListener('DOMContentLoaded', injectPrintOverride);
}
