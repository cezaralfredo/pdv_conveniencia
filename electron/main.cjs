'use strict';

const { app, BrowserWindow, shell, ipcMain } = require('electron');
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

// ─── IPC: impressão silenciosa ────────────────────────────────────────────────
ipcMain.on('silent-print', () => {
  if (!mainWindow) return;
  const opts = { silent: true, printBackground: true };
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

  mainWindow.loadURL(VPS_URL);
  mainWindow.on('closed', () => { mainWindow = null; });
}

// ─── ciclo de vida ────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  loadPrinterConfig();
  createMainWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});
