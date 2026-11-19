import express from 'express';
import cors from 'cors';
import compression from 'compression';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer } from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import crypto from 'crypto';

// ─── Grupo 1 — banco ─────────────────────────────────────────────────────────
import prisma from './server/db/client.js';

// ─── Grupo 2 — cache de sync ──────────────────────────────────────────────────
import { getSyncCache, setSyncCache } from './server/middleware/cache.js';

// ─── Grupo 3C — auditoria ────────────────────────────────────────────────────
import { auditLog } from './server/services/audit.js';

// ─── Grupo 5 — emissores Socket.io ───────────────────────────────────────────
import { setupSocketEmitters } from './server/socket.js';

// ─── Rotas da API (mesma lista usada pelos testes) ──────────────────────────────
import { registerApiRoutes } from './server/routes/index.js';

// ─── Grupo 19 — inicialização do banco ────────────────────────────────────────
import { applyMigrations } from './server/db/migrations.js';
import { seedDefaultData, warmSyncCache } from './server/db/seed.js';
import { warmPublicCatalog } from './server/services/publicCatalog.js';
import { purgeCatalog } from './server/utils/cloudflare.js';
import { startPromoExpiryJob } from './server/services/promoExpiry.js';

// ─── Grupo 0 — utilitários puros extraídos para server/utils/ ────────────────
import { HASHED_ASSET_RE } from './server/utils/constants.js';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Diretório de uploads persistente
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  // Recuperação de estado: se um cliente cair e reconectar em até 2 min, o
  // Socket.io reenvia os eventos (data:changed/data:push) perdidos na queda —
  // evita que o terminal fique com dado velho após uma micro-interrupção de rede.
  connectionStateRecovery: {
    maxDisconnectionDuration: 2 * 60 * 1000,
    skipMiddlewares: true,
  },
});

const { emitPush, emitPushNoInvalidate } = setupSocketEmitters(io);

io.on('connection', (socket) => {
  console.log('🔌 Cliente conectado via socket:', socket.id);
  socket.on('disconnect', () => console.log('❌ Socket desconectado:', socket.id));
});

app.disable('etag');

if (!process.env.DATABASE_URL) {
  console.warn('AVISO: DATABASE_URL não encontrada no ambiente. Sincronização com o Prisma pode falhar.');
}


app.use(compression()); // gzip — reduz tamanho das respostas em ~80%
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.set('Surrogate-Control', 'no-store');
  next();
});


registerApiRoutes(app, { prisma, io, emitPush, emitPushNoInvalidate, getSyncCache, setSyncCache, auditLog, uploadsDir, warmImages: true, recompressOnBoot: true });

// ---------- VERSÃO DO BUILD ----------
// Hash do index.html do build atual — muda a cada deploy. O frontend consulta
// periodicamente e se atualiza sozinho quando detecta versão nova (sem isso,
// o service worker continua servindo o app antigo até um F5 manual).
let buildVersion = 'dev';
try {
  buildVersion = crypto.createHash('sha1')
    .update(fs.readFileSync(path.join(__dirname, 'dist', 'index.html')))
    .digest('hex').slice(0, 12);
} catch { /* dist ausente (ambiente de dev) — mantém 'dev' */ }
app.get('/api/version', (req, res) => res.json({ v: buildVersion }));

// ---------- MODO OFFLINE DO APP DESKTOP (electron/offlineCache.cjs) ----------
// Lista de arquivos do build (JS/CSS/imagens com hash). O app desktop baixa
// todos para o disco enquanto está online, e assim consegue abrir o PDV
// mesmo sem internet. Público: são os mesmos arquivos estáticos do site.
let offlineAssetList = [];
try {
  const assetsRoot = path.join(__dirname, 'dist', 'assets');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  offlineAssetList = walk(assetsRoot)
    .map(f => '/assets/' + path.relative(assetsRoot, f).split(path.sep).join('/'))
    .filter(f => !f.endsWith('.map'));
} catch { /* dist ausente (dev) */ }
app.get('/api/desktop/offline-manifest', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ v: buildVersion, files: offlineAssetList });
});

// ---------- VERSÃO DO APP ANDROID (auto-update do APK, src/lib/appUpdateNative.ts) ----------
// releases/android-version.json é editado manualmente a cada novo APK gerado
// (raro — só quando algo nativo muda, não o site em si). releases/geladaosul.apk
// fica versionado no git (sem volume persistente na VPS, precisa ir junto do deploy).
const releasesDir = path.join(__dirname, 'releases');
app.get('/api/app-version', (req, res) => {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(releasesDir, 'android-version.json'), 'utf-8'));
    // Sempre https: atrás do Traefik req.protocol reporta 'http' (TLS termina
    // antes do container), e o app nunca é servido em produção sem TLS.
    res.json({ ...info, apkUrl: `https://${req.get('host')}/releases/geladaosul.apk` });
  } catch {
    res.status(404).json({ error: 'Versão do app não configurada' });
  }
});
app.use('/releases', express.static(releasesDir));

// ---------- MODO PRODUÇÃO ----------
// Assets com hash no nome (ex: POS-BGP0huFO.js) são imutáveis enquanto o hash for o mesmo.
// O Vite gera novo hash a cada build, então cache de 1 ano é seguro e elimina re-downloads.
// index.html e arquivos sem hash continuam com no-store (comportamento original mantido).
app.use(express.static(path.join(__dirname, 'dist'), {
  index: false,
  etag: false,
  maxAge: 0,
  setHeaders: (res, filePath) => {
    if (HASHED_ASSET_RE.test(filePath)) {
      // Arquivo com hash: conteúdo imutável — cache de 1 ano no browser
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      res.removeHeader('Pragma');
      res.removeHeader('Expires');
      res.removeHeader('Surrogate-Control');
    } else {
      // Sem hash (index.html, manifests): comportamento original — sempre revalidar
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
      res.set('Surrogate-Control', 'no-store');
    }
  }
}));

// SPA fallback — sempre sem cache para evitar que o browser use index.html velho
// (que referenciaria chunks com hashes antigas que não existem mais no servidor)
app.get('*', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.set('Surrogate-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});


// Suprime BadRequestError "request aborted" — ocorre quando o cliente desconecta durante upload do body
// (refresh de página, timeout de rede, upgrade WebSocket do Socket.io). Não é um erro real do servidor.
app.use((err, req, res, next) => {
  if (err && (err.type === 'request.aborted' || err.message === 'request aborted')) return res.end();
  next(err);
});

const PORT = process.env.PORT || 3001;
applyMigrations(prisma)
  .then(() => seedDefaultData(prisma))
  .then(() => warmSyncCache(prisma))
  .then(() => warmPublicCatalog(prisma))
  .then(() => {
    // Purga o cache de borda do Cloudflare a cada deploy — sem isso, as URLs
    // públicas (catálogo/logo) continuam servindo a resposta antiga da borda
    // até alguém salvar um produto ou configuração (purge sob demanda)
    purgeCatalog();
    startPromoExpiryJob({ prisma, io });
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 API Express + Socket.io rodando em: http://localhost:${PORT}`);
      console.log(`🔌 Conectado ao banco: ${process.env.DATABASE_URL?.split('@')[1] || process.env.DATABASE_URL}`);
    });
  });
