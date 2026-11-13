'use strict';

// Modo offline do app desktop.
//
// 1. CÓPIA DO SITE NO DISCO: enquanto há internet, baixa o index.html e todos
//    os arquivos do build (lista em /api/desktop/offline-manifest) para
//    %APPDATA%/Geladão Sul/offline-cache. Só baixa o que mudou (nomes com hash).
// 2. SEM INTERNET: intercepta as requisições https do site e responde do
//    disco (index.html para as telas, /assets/* para JS/CSS). /api falha
//    como falharia sem rede — o frontend então guarda a venda na fila.
// 3. DADOS LOCAIS: armazenamento chave→JSON em disco (offline-data) usado pelo
//    frontend para o snapshot de produtos/clientes/caixa e a fila de vendas.
//    Fica no disco (não no localStorage) para não ser apagado pelo Chromium.
// 4. CONEXÃO: testa /api/version a cada 15 s e avisa a tela quando muda.

const { app, net, protocol, session, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { approveWithBundle } = require('./offlineApprove.cjs');

const PROBE_INTERVAL_MS = 15000;
const PROBE_TIMEOUT_MS = 6000;
const PUBLIC_FILES = ['/favicon.png', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];
const MIME = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json', '.avif': 'image/avif',
};

function setupOffline({ startUrl, getMainWindow, onWentOffline }) {
  const origin = new URL(startUrl).origin;
  // Mesmo protocolo do sistema (https em produção; http só em teste local)
  // Sem internet intercepta http E https: o sistema é https, mas há fotos de
  // produto com link http:// externo que também precisam vir do disco.
  const schemes = ['https', 'http'];
  const cacheDir = path.join(app.getPath('userData'), 'offline-cache');
  const dataDir = path.join(app.getPath('userData'), 'offline-data');
  const shellPath = path.join(cacheDir, 'shell.html');
  const metaPath = path.join(cacheDir, 'meta.json');
  const imagesDir = path.join(cacheDir, 'images');
  const imagesIndexPath = path.join(imagesDir, 'index.json');
  fs.mkdirSync(path.join(cacheDir, 'assets'), { recursive: true });
  fs.mkdirSync(imagesDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  let online = true;
  let intercepting = false;
  let refreshing = false;

  // ─── arquivos ──────────────────────────────────────────────────────────────
  const writeAtomic = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  };
  // Só caminhos conhecidos e sem "..": /assets/... e os arquivos públicos fixos
  const cacheFileFor = (urlPath) => {
    if (PUBLIC_FILES.includes(urlPath)) return path.join(cacheDir, 'public', urlPath.slice(1));
    if (!/^\/assets\/[A-Za-z0-9._\-/]+$/.test(urlPath) || urlPath.includes('..')) return null;
    return path.join(cacheDir, ...urlPath.slice(1).split('/'));
  };
  const hasShell = () => fs.existsSync(shellPath);

  const fetchOnline = async (url, timeoutMs = 20000) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await net.fetch(url, { bypassCustomProtocolHandlers: true, signal: ctrl.signal, cache: 'no-store' });
    } finally {
      clearTimeout(t);
    }
  };

  // ─── 1. baixa/atualiza a cópia do site ────────────────────────────────────
  async function refreshCache() {
    if (refreshing || !online) return;
    refreshing = true;
    try {
      const res = await fetchOnline(origin + '/api/desktop/offline-manifest');
      if (!res.ok) return; // servidor antigo sem o endpoint
      const manifest = await res.json();
      const files = Array.isArray(manifest.files) ? manifest.files : [];
      let meta = null;
      try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')); } catch {}

      // index.html (sempre: é pequeno e é o que aponta para os arquivos novos)
      const shellRes = await fetchOnline(origin + '/painel');
      if (!shellRes.ok) return;
      const shellHtml = Buffer.from(await shellRes.arrayBuffer());

      // arquivos que ainda não estão no disco (4 por vez)
      const wanted = [...files, ...PUBLIC_FILES];
      const missing = wanted.filter(f => { const p = cacheFileFor(f); return p && !fs.existsSync(p); });
      let failed = 0;
      for (let i = 0; i < missing.length; i += 4) {
        await Promise.all(missing.slice(i, i + 4).map(async (f) => {
          try {
            const r = await fetchOnline(origin + f, 30000);
            if (!r.ok) { if (!PUBLIC_FILES.includes(f)) failed++; return; }
            writeAtomic(cacheFileFor(f), Buffer.from(await r.arrayBuffer()));
          } catch { failed++; }
        }));
      }
      // Só troca o index.html quando TODOS os arquivos que ele usa já estão no
      // disco — senão uma cópia pela metade abriria o PDV quebrado offline.
      if (failed > 0) return;
      writeAtomic(shellPath, shellHtml);
      writeAtomic(metaPath, JSON.stringify({ v: manifest.v, files, savedAt: new Date().toISOString() }));

      // Remove arquivos de builds antigos (mantém os da versão anterior também,
      // para uma tela já aberta ainda conseguir carregar chunks dela)
      const keep = new Set([...files, ...(meta?.files || [])].map(f => cacheFileFor(f)).filter(Boolean));
      const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
        e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
      for (const file of walk(path.join(cacheDir, 'assets'))) {
        if (!keep.has(file)) { try { fs.unlinkSync(file); } catch {} }
      }
      if (!app.isPackaged) console.log(`[offline] cópia do site atualizada (${files.length} arquivos, ${missing.length} baixados)`);
    } catch (err) {
      if (!app.isPackaged) console.warn('[offline] falha ao atualizar a cópia do site:', err?.message || err);
    } finally {
      refreshing = false;
    }
  }

  // ─── 1b. fotos dos produtos ───────────────────────────────────────────────
  // O frontend manda a lista de URLs das fotos (as mesmas que o PDV exibe);
  // aqui baixa as que faltam e guarda por hash da URL completa, para servir
  // exatamente a mesma URL sem internet. Índice: hash → tipo da imagem.
  let imageIndex = {};
  try { imageIndex = JSON.parse(fs.readFileSync(imagesIndexPath, 'utf-8')); } catch {}
  const imageKey = (absUrl) => crypto.createHash('sha1').update(absUrl).digest('hex');
  let cachingImages = false;
  let pendingImageList = null;

  // Baixa uma imagem; devolve { buf, type } ou null
  async function downloadImage(url) {
    try {
      const r = await fetchOnline(url, 20000);
      const type = (r.headers.get('content-type') || '').split(';')[0].trim();
      if (!r.ok || !type.startsWith('image/')) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length === 0 || buf.length > 5 * 1024 * 1024) return null; // vazia/gigante: não guarda
      return { buf, type };
    } catch { return null; }
  }

  // items: [{ id, url }] (id do produto + URL que o PDV exibe)
  async function cacheImages(items) {
    if (cachingImages) { pendingImageList = items; return; }
    cachingImages = true;
    try {
      const seen = new Set();
      const list = [];
      for (const it of (Array.isArray(items) ? items : [])) {
        const raw = typeof it === 'string' ? it : it?.url;
        if (typeof raw !== 'string' || !raw || raw.startsWith('data:')) continue; // data: já vem nos dados
        let abs;
        try { abs = new URL(raw, origin).href; } catch { continue; }
        if (!/^https?:/.test(abs) || seen.has(abs)) continue;
        seen.add(abs);
        list.push({ id: typeof it === 'object' && it?.id ? String(it.id) : null, abs });
        if (list.length >= 5000) break;
      }
      const wantedKeys = new Set(list.map(x => imageKey(x.abs)));
      const missing = list.filter(x => !imageIndex[imageKey(x.abs)]);
      let changed = false;
      for (let i = 0; i < missing.length && online; i += 4) {
        await Promise.all(missing.slice(i, i + 4).map(async ({ id, abs }) => {
          // 1º: versão otimizada do próprio servidor (WebP 320px, sempre
          // acessível — a mesma do catálogo); 2º: o link original da foto.
          const img = (id && await downloadImage(`${origin}/api/public/product-image/${encodeURIComponent(id)}?w=320`))
            || await downloadImage(abs);
          if (!img) return;
          const key = imageKey(abs);
          writeAtomic(path.join(imagesDir, key), img.buf);
          imageIndex[key] = img.type;
          changed = true;
        }));
      }
      // Remove fotos de produtos que não existem mais / trocaram de foto
      if (list.length > 0) {
        for (const key of Object.keys(imageIndex)) {
          if (!wantedKeys.has(key)) {
            try { fs.unlinkSync(path.join(imagesDir, key)); } catch {}
            delete imageIndex[key];
            changed = true;
          }
        }
      }
      if (changed) writeAtomic(imagesIndexPath, JSON.stringify(imageIndex));
      if (!app.isPackaged && missing.length) console.log(`[offline] fotos: ${Object.keys(imageIndex).length} guardadas (${missing.length} novas tentadas)`);
    } catch (err) {
      console.warn('[offline] falha ao guardar fotos:', err?.message || err);
    } finally {
      cachingImages = false;
      if (pendingImageList) { const next = pendingImageList; pendingImageList = null; void cacheImages(next); }
    }
  }

  function serveImageFromDisk(absUrl) {
    const key = imageKey(absUrl);
    const type = imageIndex[key];
    if (!type) return null;
    try {
      return new Response(fs.readFileSync(path.join(imagesDir, key)), { headers: { 'content-type': type } });
    } catch { return null; }
  }

  // ─── 2. respostas do disco quando não há internet ─────────────────────────
  function serveFromDisk(request) {
    let url;
    try { url = new URL(request.url); } catch { return Response.error(); }
    // Foto de produto guardada (do próprio site ou de outro endereço)
    if (request.method === 'GET') {
      const img = serveImageFromDisk(url.href);
      if (img) return img;
    }
    if (url.origin !== origin) return Response.error(); // fontes do Google etc.: falha rápida
    const p = url.pathname;
    if (p.startsWith('/api/') || p.startsWith('/socket.io') || p.startsWith('/uploads/')) return Response.error();
    const file = cacheFileFor(p);
    if (file) {
      if (!fs.existsSync(file)) return new Response('', { status: 404 });
      return new Response(fs.readFileSync(file), {
        headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' },
      });
    }
    // Telas do sistema (/painel/..., /login): o index.html guardado
    if (request.method === 'GET' && hasShell()) {
      return new Response(fs.readFileSync(shellPath), {
        headers: { 'content-type': MIME['.html'], 'cache-control': 'no-store' },
      });
    }
    return Response.error();
  }

  function startIntercepting() {
    if (intercepting || !hasShell()) return intercepting;
    try {
      for (const sc of schemes) protocol.handle(sc, serveFromDisk);
      intercepting = true;
    } catch (err) {
      console.warn('[offline] não foi possível ativar o modo offline:', err?.message || err);
    }
    return intercepting;
  }
  function stopIntercepting() {
    if (!intercepting) return;
    for (const sc of schemes) { try { protocol.unhandle(sc); } catch {} }
    intercepting = false;
  }

  // ─── 4. conexão ───────────────────────────────────────────────────────────
  function setOnline(value) {
    if (online === value) return;
    online = value;
    if (online) {
      stopIntercepting();
      void refreshCache();
    } else {
      startIntercepting();
    }
    const win = getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send('connectivity', { online });
    // A tela pode estar presa esperando a rede (Wi-Fi sem internet não dá
    // erro na hora): quem abriu a janela decide se recarrega do disco.
    if (!online && typeof onWentOffline === 'function') {
      try { onWentOffline(); } catch {}
    }
  }

  async function probe() {
    try {
      const res = await fetchOnline(origin + '/api/version', PROBE_TIMEOUT_MS);
      setOnline(res.ok || res.status < 500);
    } catch {
      setOnline(false);
    }
  }
  setInterval(probe, PROBE_INTERVAL_MS);
  // Testa já ao abrir: sem isso o app só descobria que estava sem internet
  // 15 s depois (e a tela ficava escura esperando o site)
  void probe();

  // ─── 3. armazenamento local para o frontend ───────────────────────────────
  const dataFile = (key) => {
    if (typeof key !== 'string' || !/^[a-z0-9-]{1,40}$/.test(key)) throw new Error('chave inválida');
    return path.join(dataDir, key + '.json');
  };
  ipcMain.handle('offline-store:get', (_e, key) => {
    try { return fs.readFileSync(dataFile(key), 'utf-8'); } catch { return null; }
  });
  ipcMain.handle('offline-store:set', (_e, key, value) => {
    const file = dataFile(key);
    if (value == null) { try { fs.unlinkSync(file); } catch {} return true; }
    if (typeof value !== 'string' || value.length > 50 * 1024 * 1024) throw new Error('valor inválido');
    writeAtomic(file, value);
    return true;
  });
  ipcMain.handle('offline:status', () => ({ online, hasCopy: hasShell() }));

  // Senha do gerente SEM INTERNET (sangria, fechamento de caixa): confere a
  // senha contra o pacote baixado do servidor e devolve a prova da operação.
  // A conta é a mesma do servidor — ver server/services/offlineApproval.js.
  let approveFailures = 0;
  let approveLockedUntil = 0;
  ipcMain.handle('offline:manager-approve', async (_e, req) => {
    const now = Date.now();
    if (now < approveLockedUntil) {
      return { ok: false, error: `Muitas tentativas. Aguarde ${Math.ceil((approveLockedUntil - now) / 1000)}s.` };
    }
    const result = await approveWithBundle(req || {});
    if (result.ok) {
      approveFailures = 0;
    } else {
      approveFailures++;
      if (approveFailures >= 5) { approveLockedUntil = Date.now() + 60_000; approveFailures = 0; }
    }
    return result;
  });
  ipcMain.on('offline:cache-images', (_e, urls) => { if (online) void cacheImages(urls); });
  // O frontend percebeu falha de rede (ex.: venda não chegou): testa já
  ipcMain.on('offline:probe', () => { void probe(); });

  // Service worker do site não é usado no app (o cache offline é este módulo)
  // e só atrapalharia: bloqueia o registro e remove o que já existir.
  session.defaultSession.clearStorageData({ storages: ['serviceworkers'] }).catch(() => {});
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: [origin + '/sw.js*', origin + '/registerSW.js*', origin + '/workbox-*'] },
    (_details, cb) => cb({ cancel: true }),
  );

  return {
    origin,
    hasShell,
    isOnline: () => online,
    isIntercepting: () => intercepting,
    refreshCache,
    // Falha ao abrir o sistema: se há cópia, entra no modo offline e devolve true
    goOfflineForLoad() {
      // Já estava servindo do disco e mesmo assim falhou: não insiste (evita
      // recarregar em loop) — quem chamou mostra a tela "sem conexão".
      if (intercepting) return false;
      online = false;
      return startIntercepting();
    },
    probe,
  };
}

module.exports = { setupOffline };
