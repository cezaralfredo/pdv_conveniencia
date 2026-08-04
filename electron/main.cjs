'use strict';

const { app, BrowserWindow, shell, ipcMain, dialog, Menu } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs   = require('fs');

let mainWindow    = null;
let selectorWindow = null;
let selectedPrinter = null;
let currentApiBase  = '';

// ─── lojas disponíveis ────────────────────────────────────────────────────────
const STORES = [
  { id: 'geladaosul', name: 'Geladão Sul', url: 'https://geladaosul.rsetbrasil.com.br', icon: '🍦' },
  { id: 'mrbebidas',  name: 'MR Bebidas',  url: 'https://mrbebidas.rsetbrasil.com.br',  icon: '🍺' },
];

// ─── persistência da impressora escolhida ────────────────────────────────────
function printerConfigPath() {
  return path.join(app.getPath('userData'), 'printer-config.json');
}
function loadPrinterConfig() {
  try {
    const data = JSON.parse(fs.readFileSync(printerConfigPath(), 'utf-8'));
    selectedPrinter = data.printer || null;
  } catch {}
}
function savePrinterConfig() {
  try { fs.writeFileSync(printerConfigPath(), JSON.stringify({ printer: selectedPrinter })); } catch {}
}

// ─── persistência da loja selecionada ────────────────────────────────────────
function serverConfigPath() {
  return path.join(app.getPath('userData'), 'server-config.json');
}
// URL pré-configurada no build (para instaladores por loja)
function getBuiltInStoreUrl() {
  try {
    const cfgPath = path.join(__dirname, 'store-default.json');
    return JSON.parse(fs.readFileSync(cfgPath, 'utf-8')).url || null;
  } catch { return null; }
}
function loadServerConfig() {
  try {
    const data = JSON.parse(fs.readFileSync(serverConfigPath(), 'utf-8'));
    return data.url || getBuiltInStoreUrl();
  } catch {
    return getBuiltInStoreUrl();
  }
}
function saveServerConfig(url) {
  try { fs.writeFileSync(serverConfigPath(), JSON.stringify({ url })); } catch {}
}

// ─── IPC: listagem e seleção de impressora ────────────────────────────────────
ipcMain.handle('get-printers', async () => {
  if (!mainWindow) return [];
  const list = await mainWindow.webContents.getPrintersAsync();
  return list.map(p => ({ name: p.name, isDefault: p.isDefault }));
});

ipcMain.handle('get-selected-printer', () => selectedPrinter);

ipcMain.handle('set-printer', (_e, name) => {
  selectedPrinter = name || null;
  savePrinterConfig();
});

// ─── IPC: impressão do recibo em janela dedicada ──────────────────────────────
ipcMain.handle('print-html', (event, html, styles) => {
  return new Promise((resolve) => {
    const printWin = new BrowserWindow({
      show: false,
      width: 400,
      height: 800,
      webPreferences: { nodeIntegration: false, contextIsolation: true },
    });

    const fullHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: Arial, sans-serif; font-size: 12px; }
    ${styles || ''}
    @page { margin: 0; size: 80mm auto; }
  </style>
</head>
<body>${html}</body>
</html>`;

    printWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(fullHtml));

    printWin.webContents.once('did-finish-load', () => {
      const opts = { silent: true, printBackground: false };
      if (selectedPrinter) opts.deviceName = selectedPrinter;
      printWin.webContents.print(opts, (success, err) => {
        if (!success) console.error('[Electron] Falha na impressão:', err);
        printWin.close();
        resolve(success);
      });
    });
  });
});

// ─── IPC: captura do comprovante em PNG (janela oculta dedicada) ─────────────
// Usa o Chromium real do Electron via capturePage() — fidelidade visual total,
// sem as divergências de métrica de texto do html2canvas (usado como fallback
// no navegador/Capacitor, onde esta API não existe). Layout é o MESMO html do
// comprovante (mesmo html/styles que o print-html recebe) — não altera nada
// de estilo, só troca window.print() por uma captura de imagem da janela.
const CAPTURE_WIDTH_CSS = 320; // mesma largura do container do comprovante em Orders.tsx
const CAPTURE_SCALE = 3;       // mesmo fator de escala usado no html2canvas (scale: 3)

ipcMain.handle('capture-receipt-png', (event, html, styles) => {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(safetyTimeout);
      resolve(result);
    };

    const safetyTimeout = setTimeout(() => {
      if (!app.isPackaged) console.error('[capture-receipt-png] timeout — abortando');
      try { captureWin?.destroy(); } catch {}
      finish(null);
    }, 15000);

    const fullHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { overflow: hidden; }
    ::-webkit-scrollbar { display: none; width: 0; height: 0; }
    body { font-family: Arial, sans-serif; background: #ffffff; }
    ${styles || ''}
  </style>
</head>
<body>${html}</body>
</html>`;

    let captureWin;
    try {
      captureWin = new BrowserWindow({
        show: false,
        width: CAPTURE_WIDTH_CSS * CAPTURE_SCALE,
        height: 100,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
        },
      });
    } catch (err) {
      if (!app.isPackaged) console.error('[capture-receipt-png] falha ao criar janela:', err);
      finish(null);
      return;
    }

    captureWin.webContents.once('did-finish-load', async () => {
      try {
        // setZoomFactor precisa ser chamado DEPOIS do carregamento — chamado
        // antes do loadURL, o zoom é resetado pela navegação e o conteúdo sai
        // renderizado em 1x dentro do canvas maior (bug encontrado e
        // confirmado nesta implementação). Escala a renderização pra alta
        // resolução (equivalente ao scale:3 do html2canvas) sem afetar o
        // layout CSS, que continua enxergando 320px de largura.
        captureWin.webContents.setZoomFactor(CAPTURE_SCALE);

        // Espera fontes carregarem (mesmo cuidado que o handleShare já toma pro html2canvas)
        await captureWin.webContents.executeJavaScript(
          'document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true).catch(() => true) : true'
        );

        // Mede a altura real do conteúdo em px CSS (scrollHeight não é afetado pelo zoomFactor)
        const contentHeightCss = await captureWin.webContents.executeJavaScript('document.body.scrollHeight');
        const targetHeightPx = Math.max(1, Math.ceil(contentHeightCss * CAPTURE_SCALE));

        captureWin.setContentSize(CAPTURE_WIDTH_CSS * CAPTURE_SCALE, targetHeightPx);

        // Um frame extra pra garantir que o repaint do resize já aconteceu
        await new Promise((r) => setTimeout(r, 50));

        const image = await captureWin.webContents.capturePage();
        const pngBase64 = image.toPNG().toString('base64');

        if (!app.isPackaged) {
          console.log('[capture-receipt-png] ok:', image.getSize(), 'bytes:', pngBase64.length);
        }

        finish(pngBase64);
      } catch (err) {
        if (!app.isPackaged) console.error('[capture-receipt-png] erro na captura:', err);
        finish(null);
      } finally {
        try { captureWin.destroy(); } catch {}
      }
    });

    captureWin.webContents.once('did-fail-load', (_e, code, desc) => {
      if (!app.isPackaged) console.error('[capture-receipt-png] falha ao carregar:', code, desc);
      try { captureWin.destroy(); } catch {}
      finish(null);
    });

    captureWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(fullHtml));
  });
});

// ─── IPC: impressão silenciosa (fallback window.print) ────────────────────────
ipcMain.on('silent-print', () => {
  if (!mainWindow) return;
  const opts = { silent: true, printBackground: false };
  if (selectedPrinter) opts.deviceName = selectedPrinter;
  mainWindow.webContents.print(opts, (success, err) => {
    if (!success) console.error('[Electron] Falha na impressão:', err);
  });
});

// ─── IPC: seleção de loja ─────────────────────────────────────────────────────
ipcMain.on('store-selected', (_e, url) => {
  saveServerConfig(url);
  currentApiBase = url;
  if (selectorWindow) {
    selectorWindow.close();
    selectorWindow = null;
  }
  createMainWindow();
});

// ─── janela de seleção de loja ────────────────────────────────────────────────
function createSelectorWindow() {
  selectorWindow = new BrowserWindow({
    width: 520,
    height: 400,
    resizable: false,
    center: true,
    title: 'Geladão Sul — Selecionar Loja',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload-selector.cjs'),
    },
  });

  selectorWindow.setMenuBarVisibility(false);
  selectorWindow.loadFile(path.join(__dirname, 'select-store.html'));
  selectorWindow.on('closed', () => { selectorWindow = null; });
}

// ─── janela principal ─────────────────────────────────────────────────────────
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'Geladão Sul',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: [`--api-base=${currentApiBase}`],
    },
  });

  mainWindow.setMenuBarVisibility(false);

  // Menu de contexto com opção para trocar de loja
  mainWindow.webContents.on('context-menu', () => {
    const menu = Menu.buildFromTemplate([
      {
        label: 'Trocar de loja',
        click: () => {
          mainWindow.close();
          createSelectorWindow();
        },
      },
      { type: 'separator' },
      { role: 'reload', label: 'Recarregar' },
      { role: 'toggleDevTools', label: 'DevTools' },
    ]);
    menu.popup({ window: mainWindow });
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.on('before-input-event', (_e, input) => {
    if (input.key === 'F12') mainWindow.webContents.openDevTools();
  });

  if (app.isPackaged) {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  } else {
    mainWindow.loadURL('http://localhost:3000');
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

// ─── auto-update ─────────────────────────────────────────────────────────────
function setupAutoUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-downloaded', () => {
    dialog.showMessageBox({
      type: 'info',
      title: 'Atualização disponível',
      message: 'Uma nova versão foi baixada. O aplicativo será reiniciado para instalar a atualização.',
      buttons: ['Reiniciar agora', 'Mais tarde'],
      defaultId: 0,
    }).then(({ response }) => {
      if (response === 0) autoUpdater.quitAndInstall();
    });
  });

  autoUpdater.on('error', (err) => {
    console.error('[AutoUpdater] Erro:', err?.message ?? err);
  });

  autoUpdater.checkForUpdatesAndNotify();
}

// ─── ciclo de vida ────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  loadPrinterConfig();

  const savedUrl = loadServerConfig();
  if (savedUrl) {
    currentApiBase = savedUrl;
    createMainWindow();
    setupAutoUpdater();
  } else {
    createSelectorWindow();
    setupAutoUpdater();
  }
});

app.on('window-all-closed', () => {
  app.quit();
});
