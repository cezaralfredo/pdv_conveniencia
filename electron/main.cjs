'use strict';

const { app, BrowserWindow, shell, ipcMain, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs   = require('fs');

let mainWindow    = null;
let selectedPrinter = null;

const VPS_URL = 'https://geladaosul.rsetbrasil.com.br';

// ─── persistência da impressora escolhida ─────────────────────────────────────
function configPath() {
  return path.join(app.getPath('userData'), 'printer-config.json');
}
function loadPrinterConfig() {
  try {
    const data = JSON.parse(fs.readFileSync(configPath(), 'utf-8'));
    selectedPrinter = data.printer || null;
  } catch {}
}
function savePrinterConfig() {
  try { fs.writeFileSync(configPath(), JSON.stringify({ printer: selectedPrinter })); } catch {}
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

// ─── IPC: impressão silenciosa (fallback window.print) ────────────────────────
ipcMain.on('silent-print', () => {
  if (!mainWindow) return;
  const opts = { silent: true, printBackground: false };
  if (selectedPrinter) opts.deviceName = selectedPrinter;
  mainWindow.webContents.print(opts, (success, err) => {
    if (!success) console.error('[Electron] Falha na impressão:', err);
  });
});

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
    },
  });

  mainWindow.setMenuBarVisibility(false);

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

  mainWindow.loadURL(VPS_URL);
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
  createMainWindow();
  setupAutoUpdater();
});

app.on('window-all-closed', () => {
  app.quit();
});
