'use strict';

const { ipcRenderer, contextBridge } = require('electron');

// Expõe API de impressoras e impressão direta para a página web
contextBridge.exposeInMainWorld('electronAPI', {
  getPrinters:         ()             => ipcRenderer.invoke('get-printers'),
  getSelectedPrinter:  ()             => ipcRenderer.invoke('get-selected-printer'),
  setPrinter:          (name)         => ipcRenderer.invoke('set-printer', name),
  printHtml:           (html, styles) => ipcRenderer.invoke('print-html', html, styles),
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
