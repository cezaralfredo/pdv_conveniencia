let _msgId = 0;

function ipcCall(type: string, payload?: unknown, timeoutMs = 5000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = ++_msgId;
    const handler = (event: MessageEvent) => {
      if (!event.data?.__eIPCResult || event.data.id !== id) return;
      window.removeEventListener('message', handler);
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.result);
    };
    window.addEventListener('message', handler);
    window.postMessage({ __eIPC: true, id, type, payload }, '*');
    setTimeout(() => {
      window.removeEventListener('message', handler);
      reject(new Error('electron IPC timeout'));
    }, timeoutMs);
  });
}

export interface ElectronAPI {
  getPrinters: () => Promise<{ name: string; isDefault: boolean }[]>;
  getSelectedPrinter: () => Promise<string | null>;
  setPrinter: (name: string) => Promise<void>;
  printHtml: (html: string, styles: string) => Promise<boolean>;
  // Captura o comprovante via Chromium real (BrowserWindow oculta + capturePage),
  // sem as divergências de renderização do html2canvas. Retorna PNG em base64
  // (sem prefixo data:) ou null se a captura falhar — quem chama deve cair de
  // volta pro html2canvas nesse caso.
  captureReceiptPng: (html: string, styles: string) => Promise<string | null>;
}

export function getElectronAPI(): ElectronAPI | null {
  if (!/Electron\//.test(navigator.userAgent)) return null;

  const native = (window as any).electronAPI as ElectronAPI | undefined;
  if (native?.printHtml) return native;

  // fallback postMessage
  return {
    getPrinters:        () => ipcCall('get-printers') as Promise<{ name: string; isDefault: boolean }[]>,
    getSelectedPrinter: () => ipcCall('get-selected') as Promise<string | null>,
    setPrinter:         (name) => ipcCall('set-printer', name) as Promise<void>,
    printHtml:          (html, styles) => ipcCall('print-html', { html, styles }) as Promise<boolean>,
    captureReceiptPng:  (html, styles) => ipcCall('capture-receipt-png', { html, styles }, 20000) as Promise<string | null>,
  };
}
