'use strict';

// App desktop Geladão Sul (v1.1+).
//
// O app abre o SITE direto (https://geladaosul.com.br/painel) em vez de levar
// uma cópia embutida do sistema: todo deploy (git push) chega no app sem
// reinstalar. O Electron só acrescenta o que o navegador não faz:
//   - impressão silenciosa na térmica escolhida (print-html / silent-print)
//   - captura do comprovante em PNG com o Chromium real (capture-receipt-png)
//   - janela própria, atalho na área de trabalho, tela de "sem conexão"

const { app, BrowserWindow, shell, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs   = require('fs');
const { setupOffline } = require('./offline.cjs');
let offline = null; // ver electron/offline.cjs (criado no app.whenReady)

// O user agent padrão leva o nome do app ("Geladão Sul/1.2.x"). O "ã" não é
// válido em cabeçalho HTTP: sem internet, o protocol.handle do modo offline
// monta os cabeçalhos da requisição e quebra em TODA requisição ("Cannot
// convert argument to a ByteString") — a tela ficava escura. Só ASCII aqui.
app.userAgentFallback = app.userAgentFallback.replace(/[^\x20-\x7e]/g, 'a');

const DEFAULT_URL = 'https://geladaosul.com.br/painel';
// `npm run electron:dev` passa --dev: abre o Vite local em vez do site
const IS_DEV = process.argv.includes('--dev');
// Só fora do instalador (testes): --url=<endereço do painel> e
// --profile=<pasta> (perfil separado, pra não mexer no app instalado)
const argValue = (name) => {
  const a = process.argv.find(x => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : null;
};
if (!app.isPackaged && argValue('profile')) app.setPath('userData', argValue('profile'));
const START_URL = (!app.isPackaged && argValue('url')) || (IS_DEV ? 'http://localhost:3000/painel' : loadStartUrl());
const START_ORIGIN = new URL(START_URL).origin;

let mainWindow   = null;
let splashWindow = null;
let selectedPrinter = null;

// ─── URL do sistema ──────────────────────────────────────────────────────────
// Padrão: site oficial. Dá pra apontar pra outro servidor criando
// %APPDATA%/Geladão Sul/server-config.json com {"url": "https://.../painel"}.
function loadStartUrl() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'server-config.json'), 'utf-8'));
    // Instaladores antigos gravavam a mesma URL aqui — continua valendo.
    if (cfg.url && /^https?:\/\//.test(cfg.url)) return cfg.url;
  } catch {}
  return DEFAULT_URL;
}

// ─── persistência da impressora escolhida ────────────────────────────────────
function printerConfigPath() {
  return path.join(app.getPath('userData'), 'printer-config.json');
}
function loadPrinterConfig() {
  try {
    const data = JSON.parse(fs.readFileSync(printerConfigPath(), 'utf-8'));
    selectedPrinter = data.printer || null;
    return;
  } catch {}
  // A v1.1 mudou o nome do app e com ele a pasta de dados: a impressora
  // escolhida no app antigo ficou para trás e tudo ia para a impressora
  // padrão do Windows (em silêncio). Traz a escolha antiga uma vez.
  for (const oldDir of ['gelado-sul-remix', 'GeladaoSul', 'geladaosul-desktop']) {
    try {
      const old = JSON.parse(fs.readFileSync(path.join(app.getPath('appData'), oldDir, 'printer-config.json'), 'utf-8'));
      if (old?.printer) {
        selectedPrinter = old.printer;
        savePrinterConfig();
        return;
      }
    } catch {}
  }
}
function savePrinterConfig() {
  try { fs.writeFileSync(printerConfigPath(), JSON.stringify({ printer: selectedPrinter })); } catch {}
}

// ─── tamanho/posição da janela ───────────────────────────────────────────────
function windowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}
function loadWindowState() {
  try { return JSON.parse(fs.readFileSync(windowStatePath(), 'utf-8')); } catch { return null; }
}
function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const maximized = mainWindow.isMaximized();
    const bounds = maximized ? (loadWindowState()?.bounds || mainWindow.getNormalBounds()) : mainWindow.getBounds();
    fs.writeFileSync(windowStatePath(), JSON.stringify({ maximized, bounds }));
  } catch {}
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
    if (success) return;
    console.error('[Electron] Falha na impressão:', err);
    // Avisa a tela (antes falhava em silêncio)
    try {
      mainWindow.webContents.executeJavaScript(
        `window.dispatchEvent(new CustomEvent('electronPrintFailed', { detail: ${JSON.stringify(String(err || ''))} }))`,
      ).catch(() => {});
    } catch {}
  });
});

// ─── tela de carregamento ────────────────────────────────────────────────────
function createSplash() {
  splashWindow = new BrowserWindow({
    width: 420,
    height: 280,
    frame: false,
    transparent: true,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });
  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  splashWindow.on('closed', () => { splashWindow = null; });
}
function closeSplash() {
  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
  splashWindow = null;
}

// ─── sem conexão ─────────────────────────────────────────────────────────────
function showOffline(failedUrl) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // Volta pra URL que falhou (mantém a tela em que o operador estava);
  // só aceita URLs do próprio sistema.
  let retry = START_URL;
  if (failedUrl && isPanel(failedUrl)) retry = failedUrl;
  mainWindow.loadFile(path.join(__dirname, 'offline.html'), { query: { retry } });
}

// Tela presa carregando o site sem internet (rede conectada mas sem saída:
// não dá erro, fica esperando): para e abre a cópia do disco, ou a tela
// "sem conexão" se este computador ainda não tem a cópia.
function recoverStuckLoad() {
  if (!mainWindow || mainWindow.isDestroyed() || !offline) return;
  const wc = mainWindow.webContents;
  if (!wc.isLoadingMainFrame()) return;
  const url = wc.getURL() || '';
  if (url.startsWith('file:')) return;
  wc.stop();
  if (offline.isIntercepting() || offline.goOfflineForLoad()) {
    loadFromDisk(url);
  } else {
    showOffline(url);
  }
}

// Abre o sistema pela cópia do disco (modo offline já ligado).
// Conta as tentativas: se a própria cópia falhar 2 vezes em 20 s, desiste e
// mostra "sem conexão" (evita recarregar em loop).
let diskLoads = [];
function loadFromDisk(url) {
  const now = Date.now();
  diskLoads = diskLoads.filter(t => now - t < 20000);
  if (diskLoads.length >= 2) { showOffline(url); return; }
  diskLoads.push(now);
  mainWindow.loadURL(url && isPanel(url) ? url : START_URL);
}

// ─── janela principal ─────────────────────────────────────────────────────────
function isInternal(url) {
  try { return new URL(url).origin === START_ORIGIN; } catch { return false; }
}
// O app desktop é SÓ o painel administrativo: /painel/... e /login.
// Catálogo público (/, /catalogo, /atacado) abre no navegador padrão.
function isPanel(url) {
  try {
    const u = new URL(url);
    if (u.origin !== START_ORIGIN) return false;
    return u.pathname === '/painel' || u.pathname.startsWith('/painel/') || u.pathname === '/login' || u.pathname.startsWith('/login/');
  } catch { return false; }
}
// Página do site fora do painel → navegador padrão, e o app volta pro painel
function leavePanel(url) {
  shell.openExternal(url);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(START_URL);
}

function createMainWindow() {
  const state = loadWindowState();
  mainWindow = new BrowserWindow({
    width: state?.bounds?.width || 1366,
    height: state?.bounds?.height || 768,
    x: state?.bounds?.x,
    y: state?.bounds?.y,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: 'Geladão Sul',
    backgroundColor: '#18181b',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      preload: path.join(__dirname, 'preload.cjs'),
      spellcheck: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  // Primeira abertura (ou última vez maximizado): abre maximizado — o PDV
  // foi desenhado pra tela cheia (1366x768 nos caixas).
  const startMaximized = !state || state.maximized;

  mainWindow.once('ready-to-show', () => {
    closeSplash();
    if (startMaximized) mainWindow.maximize();
    mainWindow.show();
    mainWindow.focus();
  });
  // Se o site demorar demais, mostra a janela mesmo assim (não fica preso no splash)
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      closeSplash();
      if (startMaximized) mainWindow.maximize();
      mainWindow.show();
    }
  }, 15000);

  mainWindow.on('close', saveWindowState);
  mainWindow.on('closed', () => { mainWindow = null; });

  // Falha ao carregar o sistema (sem internet, servidor fora) → tela "sem conexão"
  mainWindow.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* ERR_ABORTED: navegação cancelada, não é erro */) return;
    if (url && url.startsWith('file:')) return;
    // Sem internet mas com cópia do sistema no disco → abre a cópia (PDV
    // continua vendendo, vendas vão pra fila). Sem cópia → tela "sem conexão".
    if (offline && offline.goOfflineForLoad()) {
      loadFromDisk(url);
      return;
    }
    // Modo offline JÁ ligado e com cópia: este erro quase sempre é o da
    // tentativa ONLINE que chegou atrasado. Ao abrir sem internet, o teste de
    // conexão falha primeiro, liga o modo offline e já manda abrir a cópia;
    // seguem uns milissegundos e chega o erro de DNS da primeira tentativa.
    // Antes isso trocava a tela para "sem conexão" por cima da cópia que já
    // estava carregando, e o app ficava preso ali.
    if (offline && offline.isIntercepting() && offline.hasShell()) {
      if (mainWindow.webContents.isLoadingMainFrame()) return; // a cópia já está carregando
      loadFromDisk(url);
      return;
    }
    showOffline(url);
  });
  // Sistema aberto com internet: atualiza a cópia offline (só baixa o que mudou)
  mainWindow.webContents.on('did-finish-load', () => {
    const url = mainWindow?.webContents.getURL() || '';
    if (offline && url.startsWith('http') && offline.isOnline()) void offline.refreshCache();
  });

  // Links externos (WhatsApp, Google Maps, iFood...) abrem no navegador padrão;
  // páginas do próprio sistema abertas em nova aba ficam dentro do app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || isPanel(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          icon: path.join(__dirname, 'icon.png'),
          webPreferences: { nodeIntegration: false, contextIsolation: true },
        },
      };
    }
    if (/^(https?|mailto|tel|whatsapp):/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // A janela principal nunca sai do sistema (segurança: o preload expõe a impressão)
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (isPanel(url) || url.startsWith('file:')) return;
    e.preventDefault();
    if (/^(https?|mailto|tel|whatsapp):/i.test(url)) shell.openExternal(url);
  });
  // Navegação interna do React (pushState) não passa pelo will-navigate:
  // se o painel mandar pra uma rota pública (ex.: link "catálogo" do login),
  // abre no navegador e o app continua no painel.
  mainWindow.webContents.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    if (isMainFrame && isInternal(url) && !isPanel(url)) leavePanel(url);
  });
  mainWindow.webContents.on('did-navigate', (_e, url) => {
    if (isInternal(url) && !isPanel(url)) leavePanel(url);
  });

  // Atalhos: F5 recarrega, Ctrl+F5 recarrega sem cache, F11 tela cheia, F12 DevTools,
  // Ctrl +/-/0 zoom (útil em monitores pequenos)
  mainWindow.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const wc = mainWindow.webContents;
    if (input.key === 'F5') { e.preventDefault(); input.control ? wc.reloadIgnoringCache() : wc.reload(); }
    else if (input.key === 'F11') { e.preventDefault(); mainWindow.setFullScreen(!mainWindow.isFullScreen()); }
    else if (input.key === 'F12') { e.preventDefault(); wc.toggleDevTools(); }
    else if (input.control && (input.key === '=' || input.key === '+')) { e.preventDefault(); wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 3)); }
    else if (input.control && input.key === '-') { e.preventDefault(); wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3)); }
    else if (input.control && input.key === '0') { e.preventDefault(); wc.setZoomLevel(0); }
  });

  // Botão direito: copiar/colar + recarregar
  mainWindow.webContents.on('context-menu', (_e, params) => {
    const template = [];
    if (params.isEditable) {
      template.push({ role: 'cut', label: 'Recortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Colar' }, { type: 'separator' });
    } else if (params.selectionText) {
      template.push({ role: 'copy', label: 'Copiar' }, { type: 'separator' });
    }
    template.push(
      { label: 'Recarregar (F5)', click: () => mainWindow?.webContents.reload() },
      { label: 'Tela cheia (F11)', click: () => mainWindow?.setFullScreen(!mainWindow.isFullScreen()) },
      { type: 'separator' },
      { label: `Geladão Sul v${app.getVersion()}`, enabled: false },
    );
    Menu.buildFromTemplate(template).popup({ window: mainWindow });
  });

  mainWindow.loadURL(START_URL);
  // Ainda carregando depois de 12 s: testa a conexão agora (se estiver sem
  // internet, o teste chama recoverStuckLoad e abre a cópia do disco)
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.isLoadingMainFrame() && offline) {
      void offline.probe();
    }
  }, 12000);
}

// ─── IPC: "tentar de novo" na tela sem conexão ───────────────────────────────
ipcMain.on('retry-load', (_e, url) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // Pedido de quem está olhando a tela: libera novas tentativas pela cópia
  diskLoads = [];
  mainWindow.loadURL(isPanel(url) ? url : START_URL);
});

// ─── ciclo de vida ────────────────────────────────────────────────────────────
// Uma instância só: clicar no atalho de novo traz a janela aberta pra frente
// (evita dois PDVs abertos no mesmo caixa).
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    loadPrinterConfig();
    Menu.setApplicationMenu(null);
    offline = setupOffline({ startUrl: START_URL, getMainWindow: () => mainWindow, onWentOffline: recoverStuckLoad });
    // Atualiza a cópia offline também com o app aberto o dia todo (deploys novos)
    setInterval(() => { if (offline.isOnline()) void offline.refreshCache(); }, 10 * 60 * 1000);
    createSplash();
    createMainWindow();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}

process.on('uncaughtException', (err) => {
  console.error('[Electron] erro não tratado:', err);
  try { dialog.showErrorBox('Geladão Sul', `Erro inesperado: ${err?.message || err}`); } catch {}
});
