let _msgId = 0;

function ipcCall(type: string, payload?: unknown): Promise<unknown> {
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
    }, 5000);
  });
}

export interface ElectronAPI {
  getPrinters: () => Promise<{ name: string; isDefault: boolean }[]>;
  getSelectedPrinter: () => Promise<string | null>;
  setPrinter: (name: string) => Promise<void>;
  printHtml: (html: string, styles: string) => Promise<boolean>;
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
  };
}
