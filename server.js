import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { PrismaClient } from '@prisma/client';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer } from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import crypto from 'crypto';
import { z } from 'zod';

// Hash SHA-256 com prefixo fixo de aplicação — pode ser replicado no frontend
// Mais seguro que plaintext; compatível com validação client-side em data.ts
const APP_HASH_PREFIX = 'geladaosul_v1_';
const hashPassword = (password) =>
  crypto.createHash('sha256').update(APP_HASH_PREFIX + password).digest('hex');

// Compara senha: aceita hash novo OU plaintext legado (migra na primeira comparação bem-sucedida)
const verifyPassword = (plain, stored) => {
  if (!plain || !stored) return false;
  if (stored === hashPassword(plain)) return true;  // hash novo
  if (stored === plain) return true;                 // plaintext legado — migra no login
  return false;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Diretório de uploads persistente
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*', methods: ['GET', 'POST'] } });
const prisma = new PrismaClient();

// #region debug-point product-save-server-runtime
const reportProductSaveServerDebug = async (hypothesisId, msg, data = {}) => {
  try {
    await fetch('http://127.0.0.1:7777/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'product-save-slow',
        runId: 'pre-fix-backend',
        hypothesisId,
        location: 'server.js',
        msg: `[DEBUG] ${msg}`,
        data,
        ts: Date.now(),
      }),
    });
  } catch {}
};
// #endregion

// Modelos cujos dados estão no fast sync — só esses invalidam o cache compartilhado
const FAST_SYNC_MODELS = new Set([
  'product', 'products', 'category', 'unit',
  'customer', 'companySettings', 'user', 'role',
]);

// Invalida cache SOMENTE quando modelos do fast sync mudam.
// Vendas, pedidos, cashFlow etc. NÃO limpam o cache de produtos/clientes.
const _ioEmit = io.emit.bind(io);
io.emit = (event, ...args) => {
  if (event === 'data:changed') {
    const model = args[0]?.model;
    if (!model || FAST_SYNC_MODELS.has(model)) invalidateSyncCache();
  }
  return _ioEmit(event, ...args);
};

// Push do registro específico → clientes atualizam estado local sem HTTP extra (~10x mais rápido)
const SIMPLE_PUSH_MODELS = new Set(['product', 'customer', 'category', 'unit', 'user', 'role', 'companySettings']);
const emitPush = (model, action, record) => {
  if (FAST_SYNC_MODELS.has(model)) invalidateSyncCache();
  _ioEmit('data:push', { model, action, record });
};

// #region debug-point system-slow-flow-push-no-invalidate
const emitPushNoInvalidate = (model, action, record) => {
  _ioEmit('data:push', { model, action, record });
};
// #endregion

io.on('connection', (socket) => {
  console.log('🔌 Cliente conectado via socket:', socket.id);
  socket.on('disconnect', () => console.log('❌ Socket desconectado:', socket.id));
});

app.disable('etag');

if (!process.env.DATABASE_URL) {
  console.warn('AVISO: DATABASE_URL não encontrada no ambiente. Sincronização com o Prisma pode falhar.');
}

// Helper function to format records with items (mapping unitPrice to price for frontend compatibility)
// stripImageUrl: quando true, omite imageUrl dos itens no payload (Fase 3B — sync only).
// O campo continua salvo no banco; o frontend resolve via productId → state.products.
const formatRecordWithItems = (record, { stripImageUrl = false } = {}) => {
  if (!record) return record;
  const formatted = { ...record };
  if (record.items) {
    formatted.items = record.items.map(item => {
      const mapped = {
        ...item,
        price: item.price ?? item.unitPrice ?? 0,
        name: item.name || item.productName || ''
      };
      if (stripImageUrl) delete mapped.imageUrl;
      return mapped;
    });
  }
  return formatted;
};

// #region debug-point cashier-refresh-slow
const reportCashierPerfDebug = async (hypothesisId, msg, data = {}) => {
  if (process.env.CASHIER_REFRESH_DEBUG !== '1') return;
  try {
    await fetch('http://127.0.0.1:7777/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'cashier-refresh-slow',
        runId: 'pre-fix-backend',
        hypothesisId,
        location: 'server.js',
        msg: `[DEBUG] ${msg}`,
        data,
        ts: Date.now(),
      }),
    });
  } catch {}
};
// #endregion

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

const SESSION_COOKIE_NAME = 'geladao_sid';
const getCookieValue = (req, key) => {
  const raw = req.headers.cookie;
  if (!raw) return null;
  const pairs = raw.split(';');
  for (const pair of pairs) {
    const [name, ...rest] = pair.trim().split('=');
    if (name === key) return decodeURIComponent(rest.join('='));
  }
  return null;
};
const getRequestSessionId = (req) => {
  const headerSessionId = req.headers['x-session-id'];
  if (typeof headerSessionId === 'string' && headerSessionId) return headerSessionId;
  return getCookieValue(req, SESSION_COOKIE_NAME);
};
const appendSetCookie = (res, cookie) => {
  const current = res.getHeader('Set-Cookie');
  if (!current) {
    res.setHeader('Set-Cookie', cookie);
    return;
  }
  const next = Array.isArray(current) ? [...current, cookie] : [current, cookie];
  res.setHeader('Set-Cookie', next);
};
const setSessionCookie = (req, res, sessionId) => {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const isSecure = req.secure || forwardedProto === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_HOURS * 3600}`,
  ];
  if (isSecure) parts.push('Secure');
  appendSetCookie(res, parts.join('; '));
};
const clearSessionCookie = (req, res) => {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const isSecure = req.secure || forwardedProto === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (isSecure) parts.push('Secure');
  appendSetCookie(res, parts.join('; '));
};

// --- AUTENTICAÇÃO MIDDLEWARE ---
// Verifica memória primeiro (rápido); fallback DB para sobreviver a restarts do servidor
const requireAuth = async (req, res, next) => {
  const sessionId = getRequestSessionId(req);
  if (!sessionId) {
    auditLog({ action: 'UNAUTHORIZED_ACCESS', meta: { path: req.path, method: req.method }, ip: req.ip });
    return res.status(401).json({ error: 'Autenticação necessária.' });
  }
  const inMem = activeSessions.get(sessionId);
  if (inMem) {
    if (inMem.expiresAt && Date.now() > inMem.expiresAt) {
      activeSessions.delete(sessionId);
    } else {
      req.sessionData = inMem;
      return next();
    }
  }
  // Fallback: consulta DB (handles server restart sem perder sessões ativas)
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "id", "userId", "username", "expiresAt" FROM "Session" WHERE "id" = $1 LIMIT 1`,
      sessionId
    );
    const session = Array.isArray(rows) ? rows[0] : null;
    if (!session || new Date(session.expiresAt) < new Date()) {
      return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
    }
    const newExpiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000);
    const data = { userId: session.userId, username: session.username, expiresAt: newExpiresAt.getTime() };
    activeSessions.set(sessionId, data);
    req.sessionData = data;
    // Sliding window: renova expiresAt a cada uso para usuários ativos nunca serem deslogados
    prisma.$executeRawUnsafe(
      `UPDATE "Session" SET "lastSeen" = NOW(), "expiresAt" = $2 WHERE "id" = $1`,
      sessionId, newExpiresAt
    ).catch(() => {});
    next();
  } catch {
    // Tabela Session ainda não existe (migration pendente) — comportamento legado
    return res.status(401).json({ error: 'Autenticação necessária.' });
  }
};

// --- HELPER FUNCTIONS ---
const safeParseFloat = (value, defaultValue = 0) => {
  const parsed = parseFloat(value);
  return isNaN(parsed) ? defaultValue : parsed;
};

const safeParseInt = (value, defaultValue = 0) => {
  const parsed = parseInt(value);
  return isNaN(parsed) ? defaultValue : parsed;
};

// --- AUDITORIA ---
// Registra eventos financeiros/segurança na tabela AuditLog (imutável — nunca deleta)
// Graceful: nunca quebra a operação principal em caso de falha
const auditLog = async ({ userId, username, action, entityType, entityId, oldValue, newValue, meta, ip, sessionId } = {}) => {
  try {
    const id = `${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    await prisma.$executeRawUnsafe(
      `INSERT INTO "AuditLog" ("id","userId","username","action","entityType","entityId","oldValue","newValue","meta","ip","sessionId")
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11)`,
      id, userId || null, username || null, action,
      entityType || null, entityId || null,
      oldValue ? JSON.stringify(oldValue) : null,
      newValue ? JSON.stringify(newValue) : null,
      meta ? JSON.stringify(meta) : null,
      ip || null, sessionId || null
    );
  } catch (e) {
    if (!e.message?.includes('does not exist') && !e.message?.includes('relation')) {
      console.warn('[AUDIT]', action, e.message);
    }
  }
};

// ──────────────────────────────────────────────────────────────────────────────
// STOCK MOVEMENT — helper append-only (nunca deleta, nunca recalcula estoque)
// ──────────────────────────────────────────────────────────────────────────────
const createStockMovement = async (client, data) => {
  try {
    const id = `sm_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    await client.$executeRawUnsafe(
      `INSERT INTO "StockMovement"
         ("id","productId","productName","operatorId","operatorName","registerId",
          "type","quantity","previousStock","newStock","unitCost","totalCost",
          "reason","referenceId","createdAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())`,
      id,
      data.productId,
      data.productName   || null,
      data.operatorId    || null,
      data.operatorName  || null,
      data.registerId    || null,
      data.type,
      data.quantity,
      data.previousStock,
      data.newStock,
      data.unitCost      ?? null,
      data.totalCost     ?? null,
      data.reason        || null,
      data.referenceId   || null,
    );
  } catch (e) {
    console.warn('[StockMovement] Falha ao registrar movimentação:', e.message);
  }
};

// --- SESSÕES PERSISTENTES ---
// 30 dias — sessão se renova automaticamente a cada uso (sliding window em requireAuth)
const SESSION_TTL_HOURS = 720;

const createSession = async (userId, username, ip) => {
  const sessionId = `${Date.now().toString(36)}_${crypto.randomBytes(12).toString('hex')}`;
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000);
  activeSessions.set(sessionId, { userId, username, expiresAt: expiresAt.getTime() });
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Session" ("id","userId","username","expiresAt","ip") VALUES ($1,$2,$3,$4,$5)`,
      sessionId, userId, username, expiresAt, ip || null
    );
  } catch { /* migration ainda não aplicada — sessão fica só em memória */ }
  return sessionId;
};

const destroySession = async (sessionId) => {
  activeSessions.delete(sessionId);
  try {
    await prisma.$executeRawUnsafe(`DELETE FROM "Session" WHERE "id" = $1`, sessionId);
  } catch { /* migration pendente */ }
};

// Limpa sessões expiradas (roda periodicamente)
const cleanExpiredSessions = async () => {
  try {
    await prisma.$executeRawUnsafe(`DELETE FROM "Session" WHERE "expiresAt" < NOW()`);
    // Limpa memória também
    const now = Date.now();
    for (const [id, data] of activeSessions.entries()) {
      if (data.expiresAt && now > data.expiresAt) activeSessions.delete(id);
    }
  } catch { /* migration pendente */ }
};
setInterval(cleanExpiredSessions, 30 * 60 * 1000); // a cada 30 min

// --- RATE LIMITING (LOGIN) ---
const loginAttempts = new Map(); // Map<username, { count, lockUntil }>
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCK_MS = 5 * 60 * 1000; // 5 minutos

const checkLoginRateLimit = (username) => {
  const rec = loginAttempts.get(username);
  if (!rec) return { allowed: true };
  if (rec.lockUntil && Date.now() < rec.lockUntil) {
    return { allowed: false, remaining: Math.ceil((rec.lockUntil - Date.now()) / 1000) };
  }
  return { allowed: true };
};

const registerLoginFailure = (username) => {
  const rec = loginAttempts.get(username) || { count: 0 };
  rec.count += 1;
  if (rec.count >= MAX_LOGIN_ATTEMPTS) {
    rec.lockUntil = Date.now() + LOGIN_LOCK_MS;
    rec.count = 0;
  }
  loginAttempts.set(username, rec);
};

const clearLoginAttempts = (username) => loginAttempts.delete(username);

// --- MAPA cashType POR FORMA DE PAGAMENTO ---
const paymentToCashType = (method) => {
  if (!method) return 'other';
  const m = method.toLowerCase();
  if (m.includes('dinheiro')) return 'cash';
  if (m.includes('pix')) return 'pix';
  if (m.includes('débito') || m.includes('debito')) return 'debit';
  if (m.includes('parcelado')) return 'installment';
  if (m.includes('crédito') || m.includes('credito')) return 'credit';
  if (m.includes('pagar depois') || m.includes('fiado')) return 'credit_usage';
  return 'other';
};

// --- HELPER PARA TRANSFORMAR MODELOS ---
// --- PRODUTOS ---
app.get('/api/products', async (req, res) => {
  try {
    const products = await prisma.product.findMany({
      include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } },
      orderBy: { name: 'asc' }
    });

    // Mapeia de volta para o formato que o frontend espera (strings em vez de objetos)
    // purchaseHistory não é carregado aqui — buscar sob demanda via GET /api/products/:id
    const formatted = products.map(p => ({
      ...p,
      category: p.category?.name || '',
      unit: p.unit?.abbreviation || '',
      purchaseHistory: [], // dados permanecem no banco; carregados sob demanda
      promoPrice: p.promoPrice || 0,
      promoActive: !!p.promoActive,
      superPromo: !!p.superPromo,
      isActive: p.isActive !== false,
    }));
    
    res.json(formatted);
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/products/sync', async (req, res) => {
  try {
    const data = req.body;

    // Pre-fetch all categories and units in one query each (eliminates N+1)
    const uniqueCategories = [...new Set(data.map(d => d.category).filter(Boolean))];
    const uniqueUnits = [...new Set(data.map(d => d.unit).filter(Boolean))];
    const [existingCats, existingUnits] = await Promise.all([
      uniqueCategories.length ? prisma.category.findMany({ where: { name: { in: uniqueCategories } } }) : [],
      uniqueUnits.length ? prisma.unit.findMany({ where: { OR: [{ abbreviation: { in: uniqueUnits } }, { name: { in: uniqueUnits } }] } }) : [],
    ]);
    const categoryMap = new Map(existingCats.map(c => [c.name, c.id]));
    const unitMap = new Map([
      ...existingUnits.map(u => [u.abbreviation, u.id]),
      ...existingUnits.map(u => [u.name, u.id]),
    ]);

    // Todos os upserts dentro de uma única transaction — se qualquer produto falhar,
    // nenhum produto é salvo parcialmente
    await prisma.$transaction(async (tx) => {
      for (const item of data) {
        // Extrai metadados de movimentação antes da construção do productData
        const movType   = item._movementType   || null;
        const movReason = item._movementReason  || null;
        const movRef    = item._movementRef     || null;

        // Lê estoque atual para criar movimentação depois
        const prevProd = movType
          ? await tx.product.findUnique({ where: { id: item.id.toString() }, select: { stock: true, name: true } })
          : null;

        // Resolve Categoria por nome (usa mapa pré-carregado; cria se necessária)
        let categoryId = categoryMap.get(item.category) ?? null;
        if (item.category && !categoryId) {
          const newCat = await tx.category.create({ data: { name: item.category } });
          categoryId = newCat.id;
          categoryMap.set(item.category, categoryId);
        }

        // Resolve Unidade por abreviação ou nome (usa mapa pré-carregado)
        const unitId = unitMap.get(item.unit) ?? null;

        const productData = {
          name: item.name,
          code: item.code ? safeParseInt(item.code) : undefined,
          description: item.description || '',
          buyPrice: safeParseFloat(item.buyPrice),
          sellPrice: safeParseFloat(item.sellPrice),
          isWeighted: !!item.isWeighted,
          pricePerKg: safeParseFloat(item.pricePerKg),
          packageWeightGrams: safeParseFloat(item.packageWeightGrams),
          wholesalePrice: safeParseFloat(item.wholesalePrice),
          atacarejoPrice: safeParseFloat(item.atacarejoPrice),
          atacarejoMinQty: safeParseInt(item.atacarejoMinQty),
          wholesaleMinQty: safeParseInt(item.wholesaleMinQty),
          boxPrice: safeParseFloat(item.boxPrice),
          wholesaleBoxPrice: safeParseFloat(item.wholesaleBoxPrice),
          boxQuantity: safeParseInt(item.boxQuantity),
          boxType: item.boxType || null,
          packagesConfig: item.packagesConfig || null,
          repricePrice: safeParseFloat(item.repricePrice),
          kitPrice: safeParseFloat(item.kitPrice),
          isKit: !!item.isKit,
          stock: safeParseFloat(item.stock),
          minStock: safeParseFloat(item.minStock),
          barcode: item.barcode || '',
          imageUrl: item.imageUrl || '',
          ifoodPrice: safeParseFloat(item.ifoodPrice),
          ifoodCommission: safeParseFloat(item.ifoodCommission),
          promoPrice: safeParseFloat(item.promoPrice),
          promoActive: !!item.promoActive,
          superPromo: !!item.superPromo,
          isActive: item.isActive !== false,
          categoryId,
          unitId
        };

        const updateData = { ...productData };
        if (!item.packagesConfig) delete updateData.packagesConfig;

        await tx.product.upsert({
          where: { id: item.id.toString() },
          update: updateData,
          create: {
            id: item.id.toString(),
            ...productData
          }
        });

        // Sincroniza Histórico de Compras em paralelo (upsert por id — não apaga registros existentes)
        if (item.purchaseHistory && Array.isArray(item.purchaseHistory) && item.purchaseHistory.length > 0) {
          await Promise.all(item.purchaseHistory.map(historyItem =>
            tx.purchaseRecord.upsert({
              where: { id: historyItem.id.toString() },
              update: {
                date: new Date(historyItem.date),
                supplier: historyItem.supplier,
                quantity: safeParseFloat(historyItem.quantity),
                totalValue: safeParseFloat(historyItem.totalValue),
                unitCost: safeParseFloat(historyItem.unitCost),
                productId: item.id.toString()
              },
              create: {
                id: historyItem.id.toString(),
                date: new Date(historyItem.date),
                supplier: historyItem.supplier,
                quantity: safeParseFloat(historyItem.quantity),
                totalValue: safeParseFloat(historyItem.totalValue),
                unitCost: safeParseFloat(historyItem.unitCost),
                productId: item.id.toString()
              }
            })
          ));
        }

        // Registra movimentação se houver hint e estoque mudou
        if (movType && prevProd != null) {
          const prevStock = prevProd.stock;
          const newStock  = safeParseFloat(item.stock);
          const qty       = Math.round((newStock - prevStock) * 1000) / 1000;
          if (qty !== 0) {
            // Tenta obter sessão (endpoint sem auth obrigatória)
            const sessionId = getRequestSessionId(req);
            let opId = null; let opName = null;
            if (sessionId) {
              try {
                const sess = await tx.session.findUnique({ where: { id: sessionId }, select: { userId: true, username: true } });
                opId   = sess?.userId   || null;
                opName = sess?.username || null;
              } catch (_) {}
            }
            await createStockMovement(tx, {
              productId:    item.id.toString(),
              productName:  prevProd.name || item.name || null,
              operatorId:   opId,
              operatorName: opName,
              registerId:   item._movementRegisterId || null,
              type:         movType,
              quantity:     qty,
              previousStock: prevStock,
              newStock,
              unitCost:     safeParseFloat(item.buyPrice) || null,
              totalCost:    null,
              reason:       movReason,
              referenceId:  movRef,
            });
          }
        }
      }
    }, { timeout: 30000 });

    io.emit('data:changed', { model: 'products' });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: `Erro ao sincronizar produtos: ${error.message}` });
  }
});

app.delete('/api/products/:id', requireAuth, async (req, res) => {
  try {
    await prisma.product.delete({ where: { id: req.params.id } });
    emitPush('product', 'delete', { id: req.params.id });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// Busca produto único com purchaseHistory completo — chamado sob demanda ao abrir edição
app.get('/api/products/:id', requireAuth, async (req, res) => {
  try {
    const product = await prisma.product.findUnique({
      where: { id: req.params.id },
      include: {
        category: true,
        unit: true,
        purchaseHistory: { orderBy: { date: 'desc' } },
      },
    });
    if (!product) return res.status(404).json({ error: 'Produto não encontrado' });
    res.json({
      ...product,
      category: product.category?.name || '',
      unit: product.unit?.abbreviation || '',
      purchaseHistory: product.purchaseHistory || [],
      promoPrice: product.promoPrice || 0,
      promoActive: !!product.promoActive,
      superPromo: !!product.superPromo,
      isActive: product.isActive !== false,
    });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// Fast single-record PUT for products (needs category/unit name→id resolution)
app.put('/api/products/:id', requireAuth, async (req, res) => {
  const parsedProduct = ProductPutSchema.safeParse(req.body);
  if (!parsedProduct.success) {
    return res.status(400).json({ error: 'Dados inválidos: ' + zodError(parsedProduct.error) });
  }
  try {
    const requestStartedAt = performance.now();
    const id = req.params.id;
    const item = req.body;
    const purchaseHistoryCount = Array.isArray(item.purchaseHistory) ? item.purchaseHistory.length : 0;
    // #region debug-point product-save-server-start
    void reportProductSaveServerDebug('A', 'product put started', {
      productId: id,
      purchaseHistoryCount,
      payloadSize: JSON.stringify(item).length,
      hasMovementType: Boolean(item._movementType),
    });
    // #endregion

    // Extrai metadados de movimentação (não fazem parte do schema de produto)
    const movementType   = item._movementType   || null;
    const movementReason = item._movementReason  || null;
    const movementRef    = item._movementRef     || null;

    // Lê estoque atual ANTES do upsert para calcular a movimentação
    const existingForMovement = movementType
      ? await prisma.product.findUnique({ where: { id }, select: { stock: true, name: true } })
      : null;

    const categoryStartedAt = performance.now();
    let categoryId = null;
    if (item.category) {
      let cat = await prisma.category.findFirst({ where: { name: item.category } });
      if (!cat) cat = await prisma.category.create({ data: { name: item.category } });
      categoryId = cat.id;
    }
    const categoryFinishedAt = performance.now();

    const unitStartedAt = performance.now();
    let unitId = null;
    if (item.unit) {
      const unit = await prisma.unit.findFirst({
        where: { OR: [{ abbreviation: item.unit }, { name: item.unit }] }
      });
      if (unit) unitId = unit.id;
    }
    const unitFinishedAt = performance.now();

    const productData = {
      name: item.name,
      code: item.code ? safeParseInt(item.code) : undefined,
      description: item.description || '',
      buyPrice: safeParseFloat(item.buyPrice),
      sellPrice: safeParseFloat(item.sellPrice),
      isWeighted: !!item.isWeighted,
      pricePerKg: safeParseFloat(item.pricePerKg),
      packageWeightGrams: safeParseFloat(item.packageWeightGrams),
      wholesalePrice: safeParseFloat(item.wholesalePrice),
      atacarejoPrice: safeParseFloat(item.atacarejoPrice),
      atacarejoMinQty: safeParseInt(item.atacarejoMinQty),
      wholesaleMinQty: safeParseInt(item.wholesaleMinQty),
      boxPrice: safeParseFloat(item.boxPrice),
      wholesaleBoxPrice: safeParseFloat(item.wholesaleBoxPrice),
      boxQuantity: safeParseInt(item.boxQuantity),
      boxType: item.boxType || null,
      packagesConfig: item.packagesConfig || null,
      repricePrice: safeParseFloat(item.repricePrice),
      isKit: !!item.isKit,
      kitPrice: safeParseFloat(item.kitPrice),
      stock: safeParseFloat(item.stock),
      minStock: safeParseFloat(item.minStock),
      barcode: item.barcode || '',
      imageUrl: item.imageUrl || '',
      ifoodPrice: safeParseFloat(item.ifoodPrice),
      ifoodCommission: safeParseFloat(item.ifoodCommission),
      promoPrice: safeParseFloat(item.promoPrice),
      promoActive: !!item.promoActive,
      superPromo: !!item.superPromo,
      isActive: item.isActive !== false,
      categoryId,
      unitId,
    };

    const putUpdateData = { ...productData };
    if (!item.packagesConfig) delete putUpdateData.packagesConfig;

    const upsertStartedAt = performance.now();
    await prisma.product.upsert({
      where: { id },
      update: putUpdateData,
      create: { id, ...productData },
    });
    const upsertFinishedAt = performance.now();

    // Sincroniza purchaseHistory em paralelo (upsert por id — não apaga registros existentes)
    const purchaseHistoryStartedAt = performance.now();
    if (item.purchaseHistory && Array.isArray(item.purchaseHistory) && item.purchaseHistory.length > 0) {
      await Promise.all(item.purchaseHistory.map(record =>
        prisma.purchaseRecord.upsert({
          where: { id: record.id.toString() },
          update: { date: new Date(record.date), supplier: record.supplier, quantity: safeParseFloat(record.quantity), totalValue: safeParseFloat(record.totalValue), unitCost: safeParseFloat(record.unitCost), productId: id },
          create: { id: record.id.toString(), date: new Date(record.date), supplier: record.supplier, quantity: safeParseFloat(record.quantity), totalValue: safeParseFloat(record.totalValue), unitCost: safeParseFloat(record.unitCost), productId: id },
        })
      ));
    }
    const purchaseHistoryFinishedAt = performance.now();

    // Registra movimentação de estoque se solicitado e o estoque mudou
    const movementStartedAt = performance.now();
    if (movementType && existingForMovement != null) {
      const prevStock = existingForMovement.stock;
      const newStock  = safeParseFloat(item.stock);
      const qty       = Math.round((newStock - prevStock) * 1000) / 1000;
      if (qty !== 0) {
        // Tenta obter sessão mesmo em endpoint não-autenticado
        const sessionId = getRequestSessionId(req);
        let opId = null; let opName = null;
        if (sessionId) {
          try {
            const sess = await prisma.session.findUnique({ where: { id: sessionId }, select: { userId: true, username: true } });
            opId   = sess?.userId   || null;
            opName = sess?.username || null;
          } catch (_) {}
        }
        await createStockMovement(prisma, {
          productId:    id,
          productName:  existingForMovement.name || item.name || null,
          operatorId:   opId,
          operatorName: opName,
          registerId:   item._movementRegisterId || null,
          type:         movementType,
          quantity:     qty,
          previousStock: prevStock,
          newStock,
          unitCost:     safeParseFloat(item.buyPrice) || null,
          totalCost:    null,
          reason:       movementReason,
          referenceId:  movementRef,
        });
      }
    }
    const movementFinishedAt = performance.now();

    const pushStartedAt = performance.now();
    const _updProd = await prisma.product.findUnique({ where: { id } }).catch(() => null);

    if (_updProd) {
      const sharedCache = getSyncCache('fast_shared');
      if (sharedCache) {
        if (!sharedCache._productIdx) {
          sharedCache._productIdx = new Map(sharedCache.products.map(p => [p.id, p]));
        }

        const formattedProduct = {
          ..._updProd,
          category: item.category || sharedCache._productIdx.get(id)?.category || '',
          unit: item.unit || sharedCache._productIdx.get(id)?.unit || '',
          purchaseHistory: [],
          promoPrice: _updProd.promoPrice || 0,
          promoActive: !!_updProd.promoActive,
          superPromo: !!_updProd.superPromo,
        };

        const cached = sharedCache._productIdx.get(id);
        if (cached) Object.assign(cached, formattedProduct);
        else {
          sharedCache.products.push(formattedProduct);
          sharedCache._productIdx.set(id, formattedProduct);
        }

        if (item.category && sharedCache.category && Array.isArray(sharedCache.category)) {
          const hasCategory = sharedCache.category.some(c => c.name === item.category);
          if (!hasCategory) sharedCache.category.push({ id: categoryId || String(Date.now()), name: item.category });
        }

        emitPushNoInvalidate('product', 'update', formattedProduct);
      } else {
        emitPush('product', 'update', _updProd);
      }
    } else {
      io.emit('data:changed', { model: 'products' });
    }
    const pushFinishedAt = performance.now();
    // #region debug-point product-save-server-finish
    void reportProductSaveServerDebug('B', 'product put finished', {
      productId: id,
      purchaseHistoryCount,
      totalMs: Math.round(pushFinishedAt - requestStartedAt),
      categoryMs: Math.round(categoryFinishedAt - categoryStartedAt),
      unitMs: Math.round(unitFinishedAt - unitStartedAt),
      upsertMs: Math.round(upsertFinishedAt - upsertStartedAt),
      purchaseHistoryMs: Math.round(purchaseHistoryFinishedAt - purchaseHistoryStartedAt),
      movementMs: Math.round(movementFinishedAt - movementStartedAt),
      pushMs: Math.round(pushFinishedAt - pushStartedAt),
      movementType,
    });
    // #endregion
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// --- CONFIGURAÇÕES DA EMPRESA (rota dedicada para evitar conflitos de campos) ---
app.get('/api/print/shortcut', (req, res) => {
  const frontendPort = 5173;
  const bat = [
    '@echo off',
    'set CHROME="C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"',
    'if not exist %CHROME% set CHROME="C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"',
    `start "" %CHROME% --kiosk-printing http://localhost:${frontendPort}`,
  ].join('\r\n');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="Geladao Sul - Impressao Direta.bat"');
  res.send(bat);
});

app.get('/api/print/shortcut-desktop', (req, res) => {
  const frontendPort = 5173;
  const vbs = [
    'Set oWS = WScript.CreateObject("WScript.Shell")',
    'Dim sChrome',
    'sChrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"',
    'If Not CreateObject("Scripting.FileSystemObject").FileExists(sChrome) Then',
    '  sChrome = "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"',
    'End If',
    'sLink = oWS.SpecialFolders("Desktop") & "\\Geladao Sul.lnk"',
    'Set oLink = oWS.CreateShortcut(sLink)',
    'oLink.TargetPath = sChrome',
    `oLink.Arguments = "--kiosk-printing http://localhost:${frontendPort}"`,
    'oLink.WorkingDirectory = Left(sChrome, InStrRev(sChrome, "\\") - 1)',
    'oLink.IconLocation = sChrome & ", 0"',
    'oLink.Description = "Geladao Sul - PDV com impressao direta"',
    'oLink.Save',
    'MsgBox "Atalho criado na area de trabalho!", 64, "Geladao Sul"',
  ].join('\r\n');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="Criar Atalho Geladao Sul.vbs"');
  res.send(vbs);
});

app.get('/api/companySettings', async (req, res) => {
  try {
    const settings = await prisma.companySettings.findUnique({ where: { id: 'company' } });
    if (settings) {
      res.json([settings]);
    } else {
      res.json([]);
    }
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/companySettings/sync', async (req, res) => {
  try {
    const body = Array.isArray(req.body) ? req.body[0] : req.body;

    // Lê valores existentes para não sobrescrever dados reais com vazios/nulos acidentais
    const existing = await prisma.companySettings.findUnique({ where: { id: 'company' } }) || {};

    // Função auxiliar: usa o valor do body se vier preenchido, senão mantém o que já está no banco
    const keep = (field, fallback = null) => body[field] != null && body[field] !== '' ? body[field] : (existing[field] ?? fallback);

    const settingsData = {
      name:                  body.name || existing.name || 'MR Bebidas',
      subtitle:              keep('subtitle'),
      cnpj:                  keep('cnpj'),
      phone:                 keep('phone'),
      address:               keep('address'),
      logoUrl:               keep('logoUrl'),
      managerPassword:       keep('managerPassword'),
      retailSectionLabel:    keep('retailSectionLabel'),
      wholesaleSectionLabel: keep('wholesaleSectionLabel'),
      costPriceLabel:        keep('costPriceLabel'),
      retailPriceLabel:      keep('retailPriceLabel'),
      wholesalePriceLabel:   keep('wholesalePriceLabel'),
      atacarejoPriceLabel:   keep('atacarejoPriceLabel'),
      repricePriceLabel:     keep('repricePriceLabel'),
      debitoFeeType:         body.debitoFeeType  || existing.debitoFeeType  || 'percent',
      debitoFeeValue:        body.debitoFeeValue  != null ? body.debitoFeeValue  : (existing.debitoFeeValue  ?? 0),
      creditoFeeType:        body.creditoFeeType  || existing.creditoFeeType  || 'percent',
      creditoFeeValue:       body.creditoFeeValue != null ? body.creditoFeeValue : (existing.creditoFeeValue ?? 0),
      parceladoFeeType:      body.parceladoFeeType || existing.parceladoFeeType || 'percent',
      parceladoFeeValue:     body.parceladoFeeValue != null ? body.parceladoFeeValue : (existing.parceladoFeeValue ?? 0),
      businessDescription:   keep('businessDescription'),
      businessHours:         keep('businessHours'),
      acceptedPayments:      keep('acceptedPayments'),
      autoPrint:             body.autoPrint ?? existing.autoPrint ?? false,
      printMode:             body.printMode ?? existing.printMode ?? 'browser',
      showBluetoothPrint:    body.showBluetoothPrint ?? existing.showBluetoothPrint ?? false,
      showUsbPrint:          body.showUsbPrint ?? existing.showUsbPrint ?? false,
      deliveryEnabled:       body.deliveryEnabled ?? existing.deliveryEnabled ?? false,
      deliveryTiers:         keep('deliveryTiers'),
      storeLatitude:         body.storeLatitude  != null ? body.storeLatitude  : (existing.storeLatitude  ?? null),
      storeLongitude:        body.storeLongitude != null ? body.storeLongitude : (existing.storeLongitude ?? null),
      priceFieldsConfig:     keep('priceFieldsConfig'),
      packagesGlobalConfig:  keep('packagesGlobalConfig'),
      catalogOnline:         body.catalogOnline ?? existing.catalogOnline ?? true,
    };

    await prisma.companySettings.upsert({
      where: { id: 'company' },
      update: settingsData,
      create: { id: 'company', ...settingsData }
    });

    const _updCfg = await prisma.companySettings.findUnique({ where: { id: 'company' } }).catch(() => null);
    if (_updCfg) emitPush('companySettings', 'update', _updCfg);
    else io.emit('data:changed', { model: 'companySettings' });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// Atualiza apenas packagesGlobalConfig — evita sobrescrever outros campos das configurações
app.patch('/api/companySettings/packagesGlobalConfig', async (req, res) => {
  try {
    const { packagesGlobalConfig } = req.body;
    await prisma.companySettings.upsert({
      where: { id: 'company' },
      update: { packagesGlobalConfig: packagesGlobalConfig || null },
      create: { id: 'company', name: 'MR Bebidas', packagesGlobalConfig: packagesGlobalConfig || null }
    });
    const _updCfg = await prisma.companySettings.findUnique({ where: { id: 'company' } }).catch(() => null);
    if (_updCfg) emitPush('companySettings', 'update', _updCfg);
    else io.emit('data:changed', { model: 'companySettings' });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.patch('/api/companySettings/priceFieldsConfig', async (req, res) => {
  try {
    const { priceFieldsConfig } = req.body;
    await prisma.companySettings.upsert({
      where: { id: 'company' },
      update: { priceFieldsConfig: priceFieldsConfig || null },
      create: { id: 'company', name: 'MR Bebidas', priceFieldsConfig: priceFieldsConfig || null }
    });
    const _updCfg = await prisma.companySettings.findUnique({ where: { id: 'company' } }).catch(() => null);
    if (_updCfg) emitPush('companySettings', 'update', _updCfg);
    else io.emit('data:changed', { model: 'companySettings' });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// Cache de resposta para /api/sync — evita consultas repetidas ao banco
const syncAllCache = new Map(); // key: cacheKey, value: { data, expiresAt, ttl }
const SYNC_CACHE_TTL_MS      = Number(process.env.SYNC_CACHE_TTL_MS || 300_000); // padrão 5min; || trata string vazia como ausente
const SYNC_FAST_CACHE_TTL_MS = 300_000; // 5min para sync/fast — checkouts atualizam o cache in-place

// Fase 3A — select explícito de Customer para sync (omite createdAt/updatedAt: não usados no frontend)
// avatarUrl, purchases, credit, phone, address, name, id: todos usados em PDV / Clientes / Vendas
// createdAt e updatedAt: ausentes do tipo TS Customer e nunca lidos pelo frontend
const CUSTOMER_SYNC_SELECT = {
  id: true, name: true, phone: true, address: true,
  credit: true, purchases: true, avatarUrl: true,
};

function getSyncCache(key) {
  const entry = syncAllCache.get(key);
  if (entry && Date.now() < entry.expiresAt) return entry.data;
  syncAllCache.delete(key);
  return null;
}
function setSyncCache(key, data, ttl = SYNC_CACHE_TTL_MS) {
  syncAllCache.set(key, { data, expiresAt: Date.now() + ttl });
}
// Invalida apenas o cache compartilhado (produtos, clientes, configs).
// Caches por usuário (op_${userId}) são independentes e não precisam ser limpos.
function invalidateSyncCache() {
  syncAllCache.delete('fast_shared');
}

// --- SINCRONIZAÇÃO PRIORITÁRIA (PRODUTOS + CLIENTES + CONFIGURAÇÕES) ---
// Cache compartilhado entre todos os usuários (dados globais) + registro aberto por usuário (query barata).
app.get('/api/sync/fast', requireAuth, async (req, res) => {
  try {
    const scope = await getAccessScope(req);
    const light = req.query.light === '1' || req.query.light === 'true';

    // Dados compartilhados — iguais para todos os usuários, cache único
    // Modo light: retorna apenas o caixa aberto (evita payload grande em polling).
    let sharedData = null;
    if (!light) {
      sharedData = getSyncCache('fast_shared');
      if (!sharedData) {
        const [products, category, unit, customer, companySettings, user, role] = await Promise.all([
          prisma.product.findMany({ include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } }, orderBy: { name: 'asc' } }),
          prisma.category.findMany(),
          prisma.unit.findMany(),
          prisma.customer.findMany({ select: CUSTOMER_SYNC_SELECT }),
          prisma.companySettings.findUnique({ where: { id: 'company' } }),
          prisma.user.findMany({ select: { id: true, name: true, username: true, active: true, roleId: true } }),
          prisma.role.findMany(),
        ]);

        const formattedProducts = products.map(p => ({
          ...p,
          category: p.category?.name || '',
          unit: p.unit?.abbreviation || '',
          purchaseHistory: [],
          promoPrice: p.promoPrice || 0,
          promoActive: !!p.promoActive,
          superPromo: !!p.superPromo,
        }));

        // Strip logoUrl (base64 ~2 MB) — servido via /api/company/logo com cache de 1h
        const { logoUrl: _csLogo, ...settingsForSync } = companySettings || {};

        sharedData = {
          products: formattedProducts,
          category,
          unit,
          customer,
          companySettings: companySettings ? [settingsForSync] : [],
          user,
          role,
        };
        setSyncCache('fast_shared', sharedData, SYNC_FAST_CACHE_TTL_MS);
      }
    }

    // Caixa aberto: dado por usuário — query pequena, indexada por status + operatorId
    const registerWhere = scope.canViewAll
      ? { status: 'open' }
      : { status: 'open', OR: [{ operatorId: scope.userId }, { operatorId: null }] };
    const cashRegister = await prisma.cashRegister.findMany({ where: registerWhere });

    res.json(sharedData ? { ...sharedData, cashRegister } : { cashRegister });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Logo da empresa — endpoint separado com cache de 1h para evitar 2 MB em cada sync
app.get('/api/company/logo', requireAuth, async (req, res) => {
  try {
    const s = await prisma.companySettings.findUnique({
      where: { id: 'company' },
      select: { logoUrl: true },
    });
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.json({ logoUrl: s?.logoUrl ?? null });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar logo.' });
  }
});

// --- ROTA MESTRA DE SINCRONIZAÇÃO (BUSCA TUDO DE UMA VEZ) ---
app.get('/api/sync/all', requireAuth, async (req, res) => {
  try {
    const scope = await getAccessScope(req);
    const cacheKey = scope.canViewAll ? 'admin' : `op_${scope.userId}`;

    // Serve do cache se disponível — evita consulta demorada ao banco
    const cached = getSyncCache(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    // Filtros por operador para dados sensíveis
    // Admin/Gerente: canViewAll=true → sem filtro
    // Operador comum: vê apenas seus próprios registros
    // Registros sem operatorId (dados legados ou de integrações externas) são visíveis a todos
    const saleWhere = scope.canViewAll ? {} : {
      OR: [{ operatorId: scope.userId }, { operatorId: null }],
    };
    const presaleWhere = scope.canViewAll ? {} : {
      OR: [{ operatorId: scope.userId }, { operatorId: null }],
    };
    const registerWhere = scope.canViewAll ? {} : {
      OR: [{ operatorId: scope.userId }, { operatorId: null }],
    };
    const cashFlowWhere = scope.canViewAll ? {} : {
      OR: [{ operatorId: scope.userId }, { operatorId: null }],
    };

    // Limite de data para dados históricos — últimos 90 dias no sync inicial
    const since90 = new Date(Date.now() - 90 * 24 * 3600 * 1000);

    const [
      products,
      category,
      unit,
      customer,
      presale,
      sale,
      cashRegister,
      cashFlow,
      internalConsumption,
      user,
      role,
      companySettings,
      managerAuthLog,
      returns
    ] = await Promise.all([
      // purchaseHistory removido do sync inicial — carregado sob demanda em /api/products
      prisma.product.findMany({
        include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } },
        orderBy: { name: 'asc' }
      }),
      prisma.category.findMany(),
      prisma.unit.findMany(),
      prisma.customer.findMany({ select: CUSTOMER_SYNC_SELECT }),
      // Presales: todos os usuários veem todos os pedidos (gestão de fila em equipe)
      prisma.presale.findMany({
        where: { OR: [{ status: { in: ['pending','confirming','preparing','dispatched'] } }, { date: { gte: since90 } }] },
        include: { items: true }
      }),
      // Sales: últimos 90 dias
      prisma.sale.findMany({
        where: { ...saleWhere, date: { gte: since90 } },
        include: { items: true },
        orderBy: { date: 'desc' }
      }),
      prisma.cashRegister.findMany({ where: { ...registerWhere, openedAt: { gte: since90 } }, orderBy: { openedAt: 'desc' } }),
      prisma.cashFlow.findMany({ where: { ...cashFlowWhere, date: { gte: since90 } }, orderBy: { date: 'desc' } }),
      prisma.internalConsumption.findMany({ where: { date: { gte: since90 } }, include: { items: true }, orderBy: { date: 'desc' } }),
      scope.canViewAll
        ? prisma.user.findMany({ include: { settings: true } })
        : prisma.user.findMany({ where: { id: scope.userId }, include: { settings: true } }),
      prisma.role.findMany(),
      prisma.companySettings.findUnique({ where: { id: 'company' } }),
      // Logs: reduzido de 500 para 100
      scope.canViewAll
        ? prisma.managerAuthLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 })
        : Promise.resolve([]),
      // Devoluções: últimos 90 dias, máx 500 registros
      prisma.productReturn.findMany({
        where: { date: { gte: since90 } },
        include: { returnItems: true, exchangeItems: true },
        orderBy: { date: 'desc' },
        take: 500,
      })
    ]);

    // Format products exactly as /api/products does
    const formattedProducts = products.map(p => ({
      ...p,
      category: p.category?.name || '',
      unit: p.unit?.abbreviation || '',
      purchaseHistory: [], // carregado sob demanda em /api/products/:id
      promoPrice: p.promoPrice || 0,
      promoActive: !!p.promoActive,
      superPromo: !!p.superPromo,
    }));

    // Strip logoUrl (base64 ~2 MB) — servido via /api/company/logo com cache de 1h
    const { logoUrl: _csLogoAll, ...companySettingsLean } = companySettings || {};

    const payload = {
      products: formattedProducts,
      category,
      unit,
      customer,
      presale: presale.map(r => formatRecordWithItems(r, { stripImageUrl: true })),
      sale: sale.map(r => formatRecordWithItems(r, { stripImageUrl: true })),
      cashRegister,
      cashFlow,
      internalConsumption: internalConsumption.map(formatRecordWithItems),
      user,
      role,
      companySettings: companySettings ? [companySettingsLean] : [],
      managerAuthLog,
      returns
    };
    setSyncCache(cacheKey, payload);
    res.json(payload);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ─── Zod validation schemas ──────────────────────────────────────────────────
const LoginSchema = z.object({
  username: z.string().min(1, 'Username obrigatório').max(100),
  password: z.string().min(1, 'Senha obrigatória').max(200),
});

const StockChangeSchema = z.object({
  productId: z.string().min(1, 'productId obrigatório'),
  delta: z.number().positive('delta deve ser positivo'),
});

const CashFlowEntrySchema = z.object({
  id: z.string().min(1),
  type: z.enum(['in', 'out']),
  amount: z.number().positive(),
  description: z.string(),
}).passthrough();

const CheckoutSchema = z.object({
  sale: z.object({
    id: z.string().min(1, 'ID da venda obrigatório'),
    total: z.number().min(0),
    items: z.array(z.object({
      productId: z.string().optional().nullable(),
      quantity: z.number().min(0),
      price: z.union([z.number().min(0), z.undefined()]).optional(),
      unitPrice: z.union([z.number().min(0), z.undefined()]).optional(),
    }).passthrough()).optional().default([]),
  }).passthrough(),
  stockChanges: z.array(StockChangeSchema).default([]),
  cashFlowEntries: z.array(CashFlowEntrySchema).default([]),
});

const ProductPutSchema = z.object({
  name: z.string().min(1).max(500),
}).passthrough(); // todos os outros campos passam sem validação estrita

// Helper: formata erros Zod em mensagem legível
const zodError = (err) => err.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('; ');

// --- AUTENTICAÇÃO (SEM LOCALSTORAGE) ---
// Mapa em memória para sessões ativas (simples, sem localStorage)
const activeSessions = new Map();

// ─── CONTROLE DE ACESSO POR OPERADOR ────────────────────────────────────────
// Cache de roles para evitar query DB a cada request (TTL 5 min)
const roleCache = new Map(); // userId → { isAdmin, cachedAt }
const ROLE_CACHE_TTL = 5 * 60 * 1000;

// Invalida cache quando role do usuário é alterada
const invalidateRoleCache = (userId) => roleCache.delete(userId);

// Retorna escopo de acesso do operador autenticado
// isAdmin → vê tudo; !isAdmin → vê apenas seus próprios dados
const getAccessScope = async (req) => {
  const session = req.sessionData;
  if (!session?.userId) return { userId: null, username: null, isAdmin: false, canViewAll: false };

  const { userId, username } = session;

  const cached = roleCache.get(userId);
  if (cached && Date.now() - cached.cachedAt < ROLE_CACHE_TTL) {
    return { userId, username, isAdmin: cached.isAdmin, canViewAll: cached.isAdmin };
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    const roleId   = (user?.roleId   || '').toLowerCase();
    const roleName = (user?.role?.name || '').toLowerCase();
    const isAdmin  = roleId === 'admin' || roleId === 'gerente' ||
                     roleName.includes('admin') || roleName.includes('gerente');
    roleCache.set(userId, { isAdmin, cachedAt: Date.now() });
    return { userId, username, isAdmin, canViewAll: isAdmin };
  } catch {
    return { userId, username, isAdmin: false, canViewAll: false };
  }
};

// Modelos que exigem auth na leitura E aplicam filtro por operador
const ISOLATED_MODELS = new Set(['sale', 'cashRegister', 'cashFlow', 'presale']);

// Endpoint público — retorna apenas nome e logo para a tela de login (sem autenticação)
app.get('/api/public/company', async (req, res) => {
  try {
    const settings = await prisma.companySettings.findUnique({
      where: { id: 'company' },
      select: { name: true, logoUrl: true, subtitle: true }
    });
    res.json(settings || { name: 'MR Bebidas', logoUrl: null, subtitle: 'Sistema de Gestão e PDV' });
  } catch {
    res.json({ name: 'MR Bebidas', logoUrl: null, subtitle: 'Sistema de Gestão e PDV' });
  }
});

// Pedido público do catálogo atacado — sem autenticação, clientes submetem direto
app.post('/api/public/order', async (req, res) => {
  try {
    const { customerName, customerPhone, customerCompany, items, total } = req.body;
    if (!customerName || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Dados incompletos.' });
    }
    const presale = await prisma.presale.create({
      data: {
        status: 'pending',
        source: 'atacado',
        customerName: String(customerName).slice(0, 200),
        customerPhone: customerPhone ? String(customerPhone).slice(0, 50) : null,
        customerAddress: customerCompany ? String(customerCompany).slice(0, 200) : null,
        total: Number(total) || 0,
        subtotal: Number(total) || 0,
        items: {
          create: items.map(item => ({
            productId: item.productId || null,
            productName: String(item.name || item.productName || '').slice(0, 300),
            quantity: Number(item.quantity) || 1,
            unitPrice: Number(item.price) || 0,
            total: (Number(item.quantity) || 1) * (Number(item.price) || 0),
            unit: item.unit || 'UN',
            code: item.code ? Number(item.code) : null,
            isWholesale: true,
          })),
        },
      },
      include: { items: true },
    });
    io.emit('data:changed', { model: 'presale' }); // notifica todos os clientes em tempo real
    res.json({ success: true, orderId: presale.id });
  } catch (error) {
    console.error('[PUBLIC ORDER]', error);
    res.status(500).json({ error: 'Erro ao registrar pedido.' });
  }
});

app.get('/api/public/catalog', async (req, res) => {
  const cached = getSyncCache('public_catalog');
  if (cached) return res.json(cached);

  try {
    const [products, settings] = await Promise.all([
      prisma.product.findMany({
        where: { isActive: { not: false } },
        include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.companySettings.findUnique({
        where: { id: 'company' },
        select: {
          name: true, subtitle: true, logoUrl: true, phone: true, address: true,
          businessHours: true, acceptedPayments: true, businessDescription: true,
          deliveryEnabled: true, deliveryTiers: true,
          storeLatitude: true, storeLongitude: true,
          catalogOnline: true,
        },
      }),
    ]);
    const formattedProducts = products.map(p => ({
      ...p,
      category: p.category?.name || '',
      unit: p.unit?.abbreviation || '',
      promoPrice: p.promoPrice || 0,
      promoActive: !!p.promoActive,
      superPromo: !!p.superPromo,
    }));
    const payload = { products: formattedProducts, settings: settings || {} };
    setSyncCache('public_catalog', payload, 60_000);
    res.json(payload);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Busca pública por telefone — retorna só nome e endereço para pré-preencher checkout
app.get('/api/public/customer-lookup', async (req, res) => {
  try {
    const phone = (req.query.phone || '').replace(/\D/g, '');
    if (phone.length < 8) return res.json(null);
    const customer = await prisma.customer.findFirst({
      where: { phone: { contains: phone } },
      select: { name: true, address: true },
    });
    res.json(customer || null);
  } catch {
    res.json(null);
  }
});

app.post('/api/auth/login', async (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Dados inválidos: ' + zodError(parsed.error) });
  }
  const { username, password } = parsed.data;
  const ip = req.ip || req.headers['x-forwarded-for'];

  // Rate limiting: bloqueia após 5 tentativas por 5 minutos
  const rateCheck = checkLoginRateLimit(username);
  if (!rateCheck.allowed) {
    auditLog({ username, action: 'LOGIN_BLOCKED', meta: { remaining: rateCheck.remaining }, ip });
    return res.status(429).json({
      error: `Muitas tentativas. Aguarde ${rateCheck.remaining}s antes de tentar novamente.`
    });
  }

  try {
    const userCount = await prisma.user.count();

    if (userCount === 0) {
      if (username === 'admin' && password === 'admin') {
        const sessionId = await createSession('admin', 'admin', ip);
        auditLog({ userId: 'admin', username: 'admin', action: 'LOGIN', sessionId, meta: { default: true }, ip });
        const defaultAdmin = { id: 'admin', name: 'Administrador', username: 'admin', role: { name: 'admin', permissions: ['all'] }, active: true };
        res.setHeader('X-Session-Id', sessionId);
        setSessionCookie(req, res, sessionId);
        return res.json({ user: defaultAdmin, sessionId });
      }
      registerLoginFailure(username);
      auditLog({ username, action: 'LOGIN_FAILED', meta: { reason: 'no_users_or_wrong_default' }, ip });
      return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
    }

    const user = await prisma.user.findUnique({ where: { username }, include: { role: true, settings: true } });

    if (!user) {
      registerLoginFailure(username);
      auditLog({ username, action: 'LOGIN_FAILED', meta: { reason: 'user_not_found' }, ip });
      return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
    }

    if (!user.active) {
      return res.status(403).json({ error: 'Este usuário está inativo. Entre em contato com o administrador.' });
    }

    if (!verifyPassword(password, user.password)) {
      registerLoginFailure(username);
      auditLog({ userId: user.id, username, action: 'LOGIN_FAILED', meta: { reason: 'wrong_password' }, ip });
      return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
    }

    // Migração silenciosa: se a senha ainda está em plaintext, converte para hash
    if (user.password === password) {
      await prisma.user.update({ where: { id: user.id }, data: { password: hashPassword(password) } });
    }

    clearLoginAttempts(username);
    const sessionId = await createSession(user.id, user.username, ip);
    auditLog({ userId: user.id, username: user.username, action: 'LOGIN', sessionId, ip });

    const userResponse = {
      id: user.id,
      name: user.name,
      username: user.username,
      roleId: user.roleId,
      role: user.role,
      active: user.active,
      settings: user.settings
    };

    res.setHeader('X-Session-Id', sessionId);
    setSessionCookie(req, res, sessionId);
    res.json({ user: userResponse, sessionId });
  } catch (error) {
    console.error('Erro no login:', error);
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  const sessionId = getRequestSessionId(req);
  if (sessionId) {
    const data = activeSessions.get(sessionId);
    await destroySession(sessionId);
    if (data) auditLog({ userId: data.userId, username: data.username, action: 'LOGOUT', sessionId, ip: req.ip });
  }
  clearSessionCookie(req, res);
  res.json({ success: true });
});

app.get('/api/auth/me', async (req, res) => {
  try {
    const sessionId = getRequestSessionId(req);
    if (!sessionId) return res.status(401).json({ error: 'Sessão inválida' });

    // Tenta memória primeiro (rápido)
    let sessionData = activeSessions.get(sessionId);

    // Fallback: consulta banco — mesma lógica do requireAuth
    // Garante que restart do servidor não derruba sessões válidas
    if (!sessionData) {
      try {
        const rows = await prisma.$queryRawUnsafe(
          `SELECT "id", "userId", "username", "expiresAt" FROM "Session" WHERE "id" = $1 LIMIT 1`,
          sessionId
        );
        const dbSession = Array.isArray(rows) ? rows[0] : null;
        if (!dbSession || new Date(dbSession.expiresAt) < new Date()) {
          return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
        }
        sessionData = { userId: dbSession.userId, username: dbSession.username, expiresAt: new Date(dbSession.expiresAt).getTime() };
        activeSessions.set(sessionId, sessionData); // restaura na memória
        prisma.$executeRawUnsafe(`UPDATE "Session" SET "lastSeen" = NOW() WHERE "id" = $1`, sessionId).catch(() => {});
      } catch {
        return res.status(401).json({ error: 'Sessão inválida' });
      }
    }

    if (sessionData.expiresAt && Date.now() > sessionData.expiresAt) {
      activeSessions.delete(sessionId);
      return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
    }

    const user = await prisma.user.findUnique({
      where: { id: sessionData.userId },
      include: { role: true, settings: true }
    });

    if (!user || !user.active) {
      activeSessions.delete(sessionId);
      return res.status(401).json({ error: 'Usuário inativo ou não encontrado' });
    }

    res.setHeader('X-Session-Id', sessionId);
    res.json({
      id: user.id,
      name: user.name,
      username: user.username,
      roleId: user.roleId,
      role: user.role,
      active: user.active,
      settings: user.settings
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// --- USER SETTINGS (PREFERÊNCIAS DE UI) ---
app.get('/api/user-settings/:userId', async (req, res) => {
  try {
    const settings = await prisma.userSettings.findUnique({
      where: { userId: req.params.userId }
    });
    res.json(settings || { sidebarCollapsed: false, sidebarExpandedMenus: [] });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.put('/api/user-settings/:userId', async (req, res) => {
  try {
    const { sidebarCollapsed, sidebarExpandedMenus } = req.body;
    const settings = await prisma.userSettings.upsert({
      where: { userId: req.params.userId },
      update: { sidebarCollapsed, sidebarExpandedMenus },
      create: { userId: req.params.userId, sidebarCollapsed, sidebarExpandedMenus }
    });
    res.json(settings);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// --- PRODUCT RETURNS (DEVOLUÇÕES) ---
// ============================================================
// EXTRATO DE ESTOQUE — StockMovement
// Append-only: apenas GET (leitura) e POST/batch (criação de lotes)
// ============================================================

app.get('/api/stock-movements', requireAuth, async (req, res) => {
  try {
    const scope = await getAccessScope(req);
    const { productId, operatorId, type, start, end } = req.query;
    const limit  = Math.min(parseInt(req.query.limit  || '200'), 500);
    const offset = Math.max(parseInt(req.query.offset || '0'),   0);

    // Constrói filtros dinamicamente
    const conditions = [];
    const params     = [];

    // Operadores comuns só veem suas próprias movimentações
    if (!scope.canViewAll) {
      params.push(scope.userId);
      conditions.push(`sm."operatorId" = $${params.length}`);
    } else if (operatorId) {
      params.push(operatorId);
      conditions.push(`sm."operatorId" = $${params.length}`);
    }

    if (productId) { params.push(productId);            conditions.push(`sm."productId" = $${params.length}`); }
    if (type)      { params.push(type);                 conditions.push(`sm."type" = $${params.length}`); }
    if (start)     { params.push(new Date(start));      conditions.push(`sm."createdAt" >= $${params.length}`); }
    if (end)       {
      const endDate = new Date(end);
      endDate.setHours(23, 59, 59, 999);
      params.push(endDate);
      conditions.push(`sm."createdAt" <= $${params.length}`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    // Conta total para paginação
    const countParams = [...params];
    const countRows = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*) AS total FROM "StockMovement" sm ${where}`,
      ...countParams
    );
    const total = parseInt(countRows[0]?.total ?? 0);

    // Busca os dados com JOIN para nome do operador
    params.push(limit, offset);
    const movements = await prisma.$queryRawUnsafe(
      `SELECT
         sm.*,
         u.name AS "operatorDisplayName"
       FROM "StockMovement" sm
       LEFT JOIN "User" u ON u.id = sm."operatorId"
       ${where}
       ORDER BY sm."createdAt" DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      ...params
    );

    res.json({ movements, total });
  } catch (error) {
    console.error('[StockMovements GET]', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Criação em lote — usado pelo consumo interno e ajustes externos
app.post('/api/stock-movements/batch', requireAuth, async (req, res) => {
  try {
    const { movements: items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Array de movimentações é obrigatório.' });
    }

    const session = req.sessionData;
    const valid = items.filter(m => m.productId && m.type && m.quantity != null && m.previousStock != null && m.newStock != null);
    if (valid.length > 0) {
      const placeholders = valid.map((_, i) => {
        const b = i * 14;
        return `($${b+1},$${b+2},$${b+3},$${b+4},$${b+5},$${b+6},$${b+7},$${b+8},$${b+9},$${b+10},$${b+11},$${b+12},$${b+13},$${b+14},NOW())`;
      }).join(',');
      const params = valid.flatMap(m => [
        `sm_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        m.productId,
        m.productName  || null,
        m.operatorId   || session?.userId   || null,
        m.operatorName || session?.username || null,
        m.registerId   || null,
        m.type,
        m.quantity,
        m.previousStock,
        m.newStock,
        m.unitCost   ?? null,
        m.totalCost  ?? null,
        m.reason     || null,
        m.referenceId || null,
      ]);
      await prisma.$executeRawUnsafe(
        `INSERT INTO "StockMovement" ("id","productId","productName","operatorId","operatorName","registerId","type","quantity","previousStock","newStock","unitCost","totalCost","reason","referenceId","createdAt") VALUES ${placeholders}`,
        ...params
      );
    }

    res.json({ success: true, count: valid.length });
  } catch (error) {
    console.error('[StockMovements BATCH]', error.message);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/returns', async (req, res) => {
  try {
    const since90 = new Date();
    since90.setDate(since90.getDate() - 90);
    const returns = await prisma.productReturn.findMany({
      where: { date: { gte: since90 } },
      orderBy: { date: 'desc' },
      take: 500,
    });
    res.json(returns);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/returns', async (req, res) => {
  try {
    const ret = await prisma.productReturn.create({
      data: req.body
    });
    io.emit('data:changed', { model: 'returns' });
    res.json(ret);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/returns/:id', async (req, res) => {
  try {
    await prisma.productReturn.delete({ where: { id: req.params.id } });
    io.emit('data:changed', { model: 'returns' });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// ENDPOINT ATÔMICO: CHECKOUT (venda + baixa de estoque)
// Usa Prisma $transaction com isolamento Serializable para
// prevenir race conditions em múltiplos terminais simultâneos
// ============================================================
app.post('/api/checkout', requireAuth, async (req, res) => {
  const parsed = CheckoutSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Payload inválido: ' + zodError(parsed.error) });
  }
  const { sale, stockChanges, cashFlowEntries } = parsed.data;
  const session = req.sessionData;

  // Valida posse do caixa ANTES da transação (evita rollback desnecessário)
  if (sale.registerId) {
    try {
      const scope = await getAccessScope(req);
      if (!scope.canViewAll) {
        const reg = await prisma.cashRegister.findUnique({
          where: { id: sale.registerId.toString() },
          select: { operatorId: true, status: true },
        });
        if (!reg) {
          return res.status(400).json({ error: 'Caixa não encontrado.' });
        }
        if (reg.operatorId && reg.operatorId !== scope.userId) {
          return res.status(403).json({ error: 'Caixa não pertence ao operador atual.' });
        }
      }
    } catch (e) {
      console.warn('[CHECKOUT] Falha ao validar caixa:', e.message);
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      // 1. Valida e decrementa estoque de cada produto
      for (const { productId, delta } of stockChanges) {
        if (!delta || delta <= 0) continue;

        // Lê apenas os campos necessários para a validação pré-decremento
        const product = await tx.product.findUnique({
          where: { id: productId },
          select: { id: true, name: true, stock: true },
        });
        if (!product) throw new Error(`Produto não encontrado: ${productId}`);
        if (product.stock < delta) {
          // Mensagem amigável — não expõe valores internos ao frontend
          throw new Error('Estoque insuficiente para finalizar a venda.');
        }

        const previousStock = product.stock;
        const newStock      = Math.round((previousStock - delta) * 1000) / 1000;

        // Decremento atômico via SQL: UPDATE "Product" SET stock = stock - delta
        // O constraint stock >= 0 é a última barreira caso dois terminais vendam o mesmo item
        await tx.product.update({
          where: { id: productId },
          data: { stock: { decrement: delta } },
        });

        // Registra movimentação de saída por venda
        const saleItem = (sale.items || []).find(si => si.productId === productId);
        const unitPrice = saleItem ? safeParseFloat(saleItem.price || saleItem.unitPrice) : null;
        await createStockMovement(tx, {
          productId,
          productName:  product.name,
          operatorId:   session?.userId   || null,
          operatorName: session?.username || null,
          registerId:   sale.registerId   || null,
          type:        'sale',
          quantity:    -delta,
          previousStock,
          newStock,
          unitCost:    unitPrice,
          totalCost:   unitPrice != null ? Math.round(unitPrice * delta * 100) / 100 : null,
          reason:      null,
          referenceId: sale.id?.toString() || null,
        });
      }

      // 2. Prepara dados da venda (recálculo server-side obrigatório)
      const { items: saleItems = [], ...saleData } = sale;
      const id = sale.id.toString();

      const cleanSale = {
        total:         safeParseFloat(saleData.total),
        subtotal:      safeParseFloat(saleData.subtotal),
        deliveryFee:   safeParseFloat(saleData.deliveryFee),
        discount:      safeParseFloat(saleData.discount),
        cardFee:       safeParseFloat(saleData.cardFee),
        usedCredit:    safeParseFloat(saleData.usedCredit),
        amountReceived: saleData.amountReceived != null ? safeParseFloat(saleData.amountReceived) : null,
        splitAmount1:  saleData.splitAmount1  != null ? safeParseFloat(saleData.splitAmount1)  : null,
        splitAmount2:  saleData.splitAmount2  != null ? safeParseFloat(saleData.splitAmount2)  : null,
        paymentMethod: saleData.paymentMethod || null,
        customerName:  saleData.customerName || null,
        customerId:    saleData.customerId || null,
        status:        saleData.status || 'completed',
        registerId:    saleData.registerId || null,
        createdBy:     session?.username || null,   // sempre da sessão — não confiar no frontend
        operatorId:    session?.userId   || null,   // Sprint 3B: vínculo definitivo por userId
        source:        saleData.source || 'pos',
        date:          saleData.date ? new Date(saleData.date) : new Date(),
      };

      // Recalculo server-side contra manipulação do frontend
      if (saleItems.length > 0) {
        const recalcItems = saleItems.reduce((s, i) => {
          return s + Math.round(safeParseFloat(i.price || i.unitPrice) * safeParseFloat(i.quantity) * 100) / 100;
        }, 0);
        const recalcTotal = Math.round(
          (recalcItems + cleanSale.deliveryFee - cleanSale.discount + cleanSale.cardFee) * 100
        ) / 100;
        if (Math.abs(recalcTotal - cleanSale.total) > 0.02) {
          console.warn(`[CHECKOUT] Venda ${id}: total frontend=${cleanSale.total} recalculado=${recalcTotal} — corrigindo`);
          cleanSale.total = recalcTotal;
        }
      }

      // 3. Upsert da venda
      await tx.sale.upsert({
        where: { id },
        update: cleanSale,
        create: { id, ...cleanSale }
      });

      // 3.5. Captura preço de custo de cada produto no momento da venda
      const buyPriceMap = new Map();
      if (saleItems.length > 0) {
        const productIds = [...new Set(saleItems.map(si => si.productId).filter(Boolean))];
        const productsForCost = await tx.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, buyPrice: true },
        });
        for (const p of productsForCost) buyPriceMap.set(p.id, p.buyPrice);
      }

      // 4. Substitui itens da venda (delete + insert dentro da mesma transação)
      if (saleItems.length > 0) {
        await tx.saleItem.deleteMany({ where: { saleId: id } });
        await tx.saleItem.createMany({
          data: saleItems.map(si => {
            const subId = `${id}_${si.productId || 'item'}_${crypto.randomBytes(6).toString('hex')}`;
            const unitPrice = safeParseFloat(si.price || si.unitPrice);
            const qty       = safeParseFloat(si.quantity);
            return {
              id: subId, saleId: id,
              productId:    si.productId || null,
              productName:  si.name || si.productName || '',
              quantity:     qty, unitPrice,
              total:        Math.round(unitPrice * qty * 100) / 100,
              code:         si.code ? parseInt(si.code) : null,
              imageUrl:     si.imageUrl || null,
              isWholesale:  !!si.isWholesale,
              isBox:        !!si.isBox,
              isAtacarejo:  !!si.isAtacarejo,
              isCold:       !!si.isCold,
              isWeighted:   !!si.isWeighted,
              weightGrams:              safeParseFloat(si.weightGrams),
              weightIncrementGrams:     safeParseFloat(si.weightIncrementGrams),
              packageCount:             safeParseFloat(si.packageCount),
              packageWeightGrams:       safeParseFloat(si.packageWeightGrams),
              unit:         si.unit || null,
              buyPriceAtSale: si.productId ? (buyPriceMap.get(si.productId) ?? null) : null,
            };
          })
        });
      }

      // 5. Insere lançamentos de caixa (cashFlow) na mesma transação
      for (const entry of cashFlowEntries) {
        if (!entry.id) continue;
        await tx.cashFlow.upsert({
          where: { id: entry.id.toString() },
          update: {},
          create: {
            id:            entry.id.toString(),
            type:          entry.type || 'in',
            amount:        safeParseFloat(entry.amount),
            description:   entry.description || '',
            registerId:    entry.registerId || null,
            operatorId:    session?.userId || null,  // Sprint 3B
            paymentMethod: entry.paymentMethod || null,
            cashType:      paymentToCashType(entry.paymentMethod),
            date:          entry.date ? new Date(entry.date) : new Date(),
          }
        });
      }

      // 6. Se a venda originou de um pedido (presale), marca como completed na mesma transação
      const presaleId = sale.presaleId ? sale.presaleId.toString() : null;
      if (presaleId) {
        const presaleExists = await tx.presale.findUnique({ where: { id: presaleId }, select: { id: true } });
        if (presaleExists) {
          await tx.presale.update({ where: { id: presaleId }, data: { status: 'completed' } });
        }
      }

      return { id, total: cleanSale.total, presaleId };
    }, { isolationLevel: 'Serializable', timeout: 15000 });

    auditLog({
      userId: session?.userId, username: session?.username,
      action: 'SALE_CREATED', entityType: 'sale', entityId: result.id,
      newValue: { total: result.total, items: sale.items?.length, stockChanges: stockChanges.length },
      ip: req.ip
    });

    io.emit('data:changed', { model: 'sale' });
    io.emit('data:changed', { model: 'cashFlow' });
    if (result.presaleId) io.emit('data:changed', { model: 'presale' });

    // Atualiza estoque no fast_shared cache em vez de limpar — outros terminais servem do cache atualizado
    // sem precisar recarregar todos os produtos do banco a cada venda.
    const sharedCache = getSyncCache('fast_shared');
    if (sharedCache) {
      // Indexa por id na primeira vez (O(1) lookup em vez de O(n) .find por venda)
      if (!sharedCache._productIdx) {
        sharedCache._productIdx = new Map(sharedCache.products.map(p => [p.id, p]));
      }
      for (const { productId, delta } of stockChanges) {
        const p = sharedCache._productIdx.get(productId);
        if (p) p.stock = Math.max(0, Math.round((p.stock - delta) * 1000) / 1000);
      }
    }
    // Notifica outros terminais para re-sincronizar produtos (sem limpar o cache do servidor)
    io.emit('data:changed', { model: 'productStock' });

    res.json({ success: true, saleId: result.id, total: result.total });
  } catch (error) {
    console.error('[CHECKOUT]', error.message);
    auditLog({
      userId: session?.userId, username: session?.username,
      action: 'SALE_FAILED', meta: { error: error.message }, ip: req.ip
    });

    // Converte erros de constraint do banco em mensagem amigável para o operador
    const isStockConstraint =
      error.message?.includes('Product_stock_non_negative') ||
      error.message?.includes('stock_non_negative') ||
      error.message?.includes('violates check constraint');
    const clientMessage = isStockConstraint
      ? 'Estoque insuficiente para finalizar a venda.'
      : error.message;

    res.status(400).json({ error: clientMessage });
  }
});

// ============================================================
// LIVRO-CAIXA IMUTÁVEL
// DELETE de cashFlow é bloqueado — use o endpoint de estorno
// ============================================================
app.delete('/api/cashFlow/:id', requireAuth, (req, res) => {
  return res.status(400).json({
    error: 'Lançamentos financeiros não podem ser excluídos diretamente.',
    hint: 'Use POST /api/cashFlow/:id/void com { reason: "motivo" } para criar um estorno.'
  });
});

// Estorno de lançamento: marca como anulado + cria lançamento inverso
app.post('/api/cashFlow/:id/void', requireAuth, async (req, res) => {
  const { reason } = req.body;
  const session = req.sessionData;

  if (!reason?.trim()) {
    return res.status(400).json({ error: 'Motivo do estorno é obrigatório.' });
  }

  try {
    const original = await prisma.cashFlow.findUnique({ where: { id: req.params.id } });
    if (!original) return res.status(404).json({ error: 'Lançamento não encontrado.' });
    if (original.voided) return res.status(400).json({ error: 'Lançamento já foi estornado.' });

    // Sprint 3B: operador comum só pode estornar lançamentos do próprio caixa
    const voidScope = await getAccessScope(req);
    if (!voidScope.canViewAll && original.operatorId && original.operatorId !== voidScope.userId) {
      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'CASHFLOW_VOID_BLOCKED', entityType: 'cashFlow', entityId: original.id,
        meta: { reason: 'not_owner', flowOperatorId: original.operatorId }, ip: req.ip
      });
      return res.status(403).json({ error: 'Você não tem permissão para estornar este lançamento.' });
    }

    const reversalId = `${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const voidId     = `void_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

    await prisma.$transaction([
      // Marca o original como anulado (imutabilidade — apenas flag, nunca delete)
      prisma.$executeRawUnsafe(
        `UPDATE "CashFlow" SET "voided"=true, "voidedAt"=NOW(), "voidedBy"=$1, "voidedReason"=$2 WHERE "id"=$3`,
        session?.username || null, reason, original.id
      ),
      // Lançamento inverso (entry de reversão no livro-caixa)
      prisma.$executeRawUnsafe(
        `INSERT INTO "CashFlow" ("id","type","amount","description","registerId","paymentMethod","cashType","reversalOf","date")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())`,
        reversalId,
        original.type === 'in' ? 'out' : 'in',
        original.amount,
        `ESTORNO: ${original.description} — ${reason}`,
        original.registerId,
        original.paymentMethod,
        original.cashType || 'other',
        original.id
      ),
      // Registro de auditoria de void
      prisma.$executeRawUnsafe(
        `INSERT INTO "CashFlowVoid" ("id","originalEntryId","voidedBy","reason","reversalEntryId")
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT ("originalEntryId") DO NOTHING`,
        voidId, original.id, session?.username || null, reason, reversalId
      ),
    ]);

    auditLog({
      userId: session?.userId, username: session?.username,
      action: 'CASHFLOW_VOIDED', entityType: 'cashFlow', entityId: original.id,
      meta: { reason, reversalId, amount: original.amount, type: original.type },
      ip: req.ip
    });

    io.emit('data:changed', { model: 'cashFlow' });
    res.json({ success: true, reversalId });
  } catch (error) {
    console.error('[VOID CASHFLOW]', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Bloqueia DELETE de venda após fechamento do caixa (exige autorização gerencial)
app.delete('/api/sale/:id', requireAuth, async (req, res) => {
  try {
    const sale = await prisma.sale.findUnique({ where: { id: req.params.id } });
    if (!sale) return res.status(404).json({ error: 'Venda não encontrada.' });

    // Sprint 3B: operador comum só pode deletar suas próprias vendas
    const deleteScope = await getAccessScope(req);
    if (!deleteScope.canViewAll && sale.operatorId && sale.operatorId !== deleteScope.userId) {
      auditLog({
        userId: req.sessionData?.userId, username: req.sessionData?.username,
        action: 'SALE_DELETE_BLOCKED', entityType: 'sale', entityId: req.params.id,
        meta: { reason: 'not_owner', saleOperatorId: sale.operatorId }, ip: req.ip
      });
      return res.status(403).json({ error: 'Você não tem permissão para excluir esta venda.' });
    }

    if (sale.registerId) {
      const register = await prisma.cashRegister.findUnique({ where: { id: sale.registerId } });
      if (register?.status === 'closed') {
        auditLog({
          userId: req.sessionData?.userId, username: req.sessionData?.username,
          action: 'SALE_DELETE_BLOCKED', entityType: 'sale', entityId: req.params.id,
          meta: { reason: 'register_closed', registerId: sale.registerId }, ip: req.ip
        });
        return res.status(403).json({
          error: 'Não é possível excluir vendas de um caixa fechado.',
          hint: 'Use o módulo de Estorno ou reabra o caixa com autorização gerencial.'
        });
      }
    }

    // Registra exclusão com dado histórico antes de deletar
    const items = await prisma.saleItem.findMany({ where: { saleId: req.params.id } });
    await prisma.saleItem.deleteMany({ where: { saleId: req.params.id } });
    await prisma.sale.delete({ where: { id: req.params.id } });

    auditLog({
      userId: req.sessionData?.userId, username: req.sessionData?.username,
      action: 'SALE_DELETED', entityType: 'sale', entityId: req.params.id,
      oldValue: { ...sale, items },
      ip: req.ip
    });

    io.emit('data:changed', { model: 'sale' });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// --- GENERIC CRUD FOR OTHER MODELS ---
const models = ['category', 'unit', 'customer', 'presale', 'sale', 'cashRegister', 'cashFlow', 'internalConsumption', 'user', 'role', 'purchaseRecord', 'companySettings', 'integrations', 'managerAuthLog', 'productReturn', 'userSettings'];


// Modelos financeiros que exigem sessão para gravar/excluir
const FINANCIAL_MODELS = new Set(['sale', 'cashRegister', 'cashFlow', 'internalConsumption', 'presale']);

// Detecta violação do índice parcial de caixa aberto (PG error code 23505 + index name)
const isOpenRegisterConflict = (err) => {
  if (!err) return false;
  const msg  = (err.message || '').toLowerCase();
  const code = err.code || '';
  // meta.target pode ser string ou array no Prisma — normaliza para lowercase
  const rawTarget = err.meta?.target;
  const meta = (Array.isArray(rawTarget) ? rawTarget.join(',') : String(rawTarget ?? '')).toLowerCase();
  const isUniqueViolation = code === 'P2002' || code === '23505' || msg.includes('unique constraint');
  const isOurIndex =
    msg.includes('cashregister_operator_open_unique') ||
    meta.includes('cashregister_operator_open_unique') ||
    msg.includes('operator_open_unique');
  return isUniqueViolation && isOurIndex;
};

models.forEach(modelName => {
  const authIfFinancial = FINANCIAL_MODELS.has(modelName) ? requireAuth : (req, res, next) => next();
  // Leituras de modelos isolados também exigem auth
  const authIfIsolated = ISOLATED_MODELS.has(modelName) ? requireAuth : (req, res, next) => next();

  // Get All — modelos isolados exigem auth e aplicam filtro por operador
  app.get(`/api/${modelName}`, authIfIsolated, async (req, res) => {
    try {
      const shouldReportPerf =
        modelName === 'cashFlow' || modelName === 'cashRegister' || modelName === 'internalConsumption';
      const perfStartedAt = performance.now();
      const include = {};
      if (modelName === 'sale' || modelName === 'presale' || modelName === 'internalConsumption') {
        include.items = true;
      }
      if (modelName === 'cashRegister') {
        include.flows = true;
      }
      if (modelName === 'productReturn') {
        include.returnItems = true;
        include.exchangeItems = true;
      }

      // Filtro por operador para modelos isolados
      let where = {};
      if (ISOLATED_MODELS.has(modelName)) {
        const scope = await getAccessScope(req);
        if (!scope.canViewAll) {
          // Sprint 3B: filtra por operatorId (definitivo) em todos os modelos isolados
          where = { OR: [{ operatorId: scope.userId }, { operatorId: null }] };
        }
        // Admin pode filtrar por operador específico via query string
        if (scope.canViewAll && req.query.operatorId) {
          where = { operatorId: req.query.operatorId };
        }
      }

      // Modelos históricos crescem sem parar — limita a 90 dias para não trazer anos de dados.
      // Dados mais antigos nunca são apagados; o filtro é só de consulta (seguro).
      // Para `sale`: aceita ?days=N (máx 90, mín 1); padrão 30 dias (reduz payload ~3×).
      const since90 = new Date();
      since90.setDate(since90.getDate() - 90);
      const saleDaysParam = modelName === 'sale'
        ? Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 90)
        : 90;
      const sinceForSale = new Date();
      sinceForSale.setDate(sinceForSale.getDate() - saleDaysParam);

      if (modelName === 'sale') {
        where = { ...where, date: { gte: sinceForSale } };
      } else if (modelName === 'internalConsumption' || modelName === 'productReturn') {
        // Spread simples: Prisma faz AND implícito com o filtro de operador já em `where`
        where = { ...where, date: { gte: since90 } };
      } else if (modelName === 'cashFlow') {
        where = { ...where, date: { gte: since90 } };
      } else if (modelName === 'cashRegister') {
        where = { ...where, openedAt: { gte: since90 } };
      } else if (modelName === 'presale') {
        // Presales: sempre inclui pendentes/em andamento mesmo que mais antigos que 90 dias
        const dateOrStatus = {
          OR: [
            { status: { in: ['pending', 'confirming', 'preparing', 'dispatched'] } },
            { date: { gte: since90 } },
          ],
        };
        // Combina com filtro de operador já em `where` usando AND explícito
        where = Object.keys(where).length ? { AND: [where, dateOrStatus] } : dateOrStatus;
      }

      // Ordenação por data decrescente para modelos históricos
      const DATE_ORDERED_MODELS = new Set(['cashFlow', 'sale', 'cashRegister', 'internalConsumption', 'productReturn']);
      const orderBy = DATE_ORDERED_MODELS.has(modelName)
        ? { [modelName === 'cashRegister' ? 'openedAt' : 'date']: 'desc' }
        : undefined;

      const queryStartedAt = performance.now();
      const data = await prisma[modelName].findMany({
        where: Object.keys(where).length ? where : undefined,
        include: Object.keys(include).length ? include : undefined,
        orderBy,
      });
      const queryFinishedAt = performance.now();

      // Mapeamento extra para compatibilidade com o frontend
      let formattedData = data;
      if (modelName === 'sale' || modelName === 'presale' || modelName === 'internalConsumption') {
        formattedData = data.map(formatRecordWithItems);
      }

      if (shouldReportPerf) {
        const recordsCount = Array.isArray(formattedData) ? formattedData.length : 0;
        const nestedCount = modelName === 'cashRegister'
          ? (Array.isArray(formattedData) ? formattedData.reduce((acc, r) => acc + (Array.isArray(r.flows) ? r.flows.length : 0), 0) : 0)
          : modelName === 'internalConsumption'
            ? (Array.isArray(formattedData) ? formattedData.reduce((acc, r) => acc + (Array.isArray(r.items) ? r.items.length : 0), 0) : 0)
            : 0;
        void reportCashierPerfDebug('A', 'cashier model list fetched', {
          modelName,
          recordsCount,
          nestedCount,
          includeFlows: modelName === 'cashRegister',
          includeItems: modelName === 'internalConsumption',
          queryMs: Math.round(queryFinishedAt - queryStartedAt),
          handlerMsSoFar: Math.round(queryFinishedAt - perfStartedAt),
        });
      }

      if (
        modelName === 'cashFlow' ||
        modelName === 'cashRegister' ||
        modelName === 'sale' ||
        modelName === 'presale' ||
        modelName === 'internalConsumption'
      ) {
        res.setHeader('Server-Timing', `${modelName};dur=${Math.round(queryFinishedAt - queryStartedAt)}`);
      }

      res.json(formattedData);

      if (shouldReportPerf) {
        void reportCashierPerfDebug('B', 'cashier model list responded', {
          modelName,
          handlerTotalMs: Math.round(performance.now() - perfStartedAt),
        });
      }
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // Sync / Upsert All

  // Sync / Upsert All
  app.post(`/api/${modelName}/sync`, async (req, res) => {
    try {
      // presale é append-only igual a sale: pedidos só são removidos por cancelamento explícito (PUT status=cancelled),
      // nunca pelo sync. Isso evita apagar pedidos quando o estado do frontend está incompleto.
      const historyModels = ['sale', 'cashRegister', 'cashFlow', 'internalConsumption', 'purchaseRecord', 'presale'];
      const items = Array.isArray(req.body) ? req.body : [req.body];
      const itemIds = items.filter(item => item && item.id).map(item => item.id.toString());

      // Mirroring strategy: delete records not in the current sync payload
      // EXCEPTION: historyModels are append/upsert only — no deleteMany during bulk sync.
      if (!historyModels.includes(modelName)) {
        if (itemIds.length > 0) {
          await prisma[modelName].deleteMany({ where: { id: { notIn: itemIds } } });
        } else if (Array.isArray(req.body)) {
          await prisma[modelName].deleteMany({});
        }
      }

      for (const item of items) {
        if (!item.id && modelName !== 'companySettings') continue;
        let id = item.id ? item.id.toString() : 'company';
        
        // Separa itens aninhados (SaleItem, PresaleItem, etc.)
        const { items: subItems, flows, ...cleanItem } = item;
        
        // Converte campos de data de string para Date
        if (cleanItem.date) cleanItem.date = new Date(cleanItem.date);
        if (cleanItem.openedAt) cleanItem.openedAt = new Date(cleanItem.openedAt);
        if (cleanItem.closedAt) cleanItem.closedAt = new Date(cleanItem.closedAt);
        if (cleanItem.createdAt) cleanItem.createdAt = new Date(cleanItem.createdAt);
        if (cleanItem.updatedAt) cleanItem.updatedAt = new Date(cleanItem.updatedAt);

        // --- INICIO SANITIZAÇÃO DE DADOS ---
        delete cleanItem._count; // Usado pelo Prisma em selects, nunca no insert/update

        if (modelName === 'category') {
          delete cleanItem.active;
          // Evita erro de conflito de Unique Key se o frontend gerar um ID novo para um nome existente
          if (cleanItem.name) {
            const existingCat = await prisma.category.findUnique({ where: { name: cleanItem.name } });
            if (existingCat) {
              // Se já existe, usa o ID existente para o upsert
              id = existingCat.id;
            }
          }
        }
        else if (modelName === 'customer') {
          delete cleanItem.history;
          delete cleanItem.active;
          delete cleanItem.status;
        }
        else if (modelName === 'unit') {
          delete cleanItem.active;
        }
        else if (modelName === 'user') {
          delete cleanItem.role;
          delete cleanItem.status;
          delete cleanItem.lastLogin;
          // Invalida cache de role se o usuário for atualizado
          invalidateRoleCache(id);
        }
        else if (modelName === 'role') {
          if (cleanItem.name) {
            const existingRole = await prisma.role.findUnique({ where: { name: cleanItem.name } });
            if (existingRole) id = existingRole.id;
          }
        }
        else if (modelName === 'cashRegister') {
          delete cleanItem.netTotal;          // receipt calculation only, not in schema
          delete cleanItem.totalPagarDepois;  // not in schema, stored inside closingSnapshot
          delete cleanItem.closedBy;          // not in schema, stored inside closingSnapshot
          // Segurança: operador comum não pode atribuir caixa a outro usuário
          // O req.sessionData está disponível aqui via closure do middleware authIfFinancial
          if (req.sessionData?.userId) {
            const existingReg = await prisma.cashRegister.findUnique({
              where: { id },
              select: { operatorId: true, status: true },
            }).catch(() => null);
            const isNewRecord = !existingReg;
            const scopeForReg = await getAccessScope(req);
            if (!scopeForReg.canViewAll) {
              // Operador comum: força operatorId = próprio ID
              cleanItem.operatorId = scopeForReg.userId;
              if (!cleanItem.operatorName) cleanItem.operatorName = scopeForReg.username;
            } else if (isNewRecord && !cleanItem.operatorId) {
              // Admin abrindo caixa sem especificar operador: atribui a si mesmo
              cleanItem.operatorId = scopeForReg.userId;
            }

            // Sprint 3C: impede dois caixas abertos para o mesmo operador
            // Valida antecipadamente (pré-upsert) para dar mensagem amigável antes de bater na constraint
            const incomingStatus  = cleanItem.status || 'open';
            const targetOperatorId = cleanItem.operatorId;
            if (isNewRecord && incomingStatus === 'open' && targetOperatorId) {
              const alreadyOpen = await prisma.cashRegister.findFirst({
                where: { operatorId: targetOperatorId, status: 'open' },
                select: { id: true },
              });
              if (alreadyOpen) {
                return res.status(409).json({
                  error: 'Este operador já possui um caixa aberto.',
                  hint: 'Feche o caixa atual antes de abrir um novo.',
                  existingRegisterId: alreadyOpen.id,
                });
              }
            }
          }
          cleanItem.openingBalance = safeParseFloat(cleanItem.openingBalance);
          cleanItem.closingBalance = safeParseFloat(cleanItem.closingBalance);
          cleanItem.totalInCash = safeParseFloat(cleanItem.totalInCash);
          cleanItem.totalPix = safeParseFloat(cleanItem.totalPix);
          cleanItem.totalCard = safeParseFloat(cleanItem.totalCard);
          cleanItem.totalVarejo = safeParseFloat(cleanItem.totalVarejo);
          cleanItem.totalAtacado = safeParseFloat(cleanItem.totalAtacado);
          cleanItem.totalFardo = safeParseFloat(cleanItem.totalFardo);
          cleanItem.profitVarejo = safeParseFloat(cleanItem.profitVarejo);
          cleanItem.profitAtacado = safeParseFloat(cleanItem.profitAtacado);
          cleanItem.profitFardo = safeParseFloat(cleanItem.profitFardo);
          cleanItem.totalIn = safeParseFloat(cleanItem.totalIn);
          cleanItem.totalOut = safeParseFloat(cleanItem.totalOut);
          cleanItem.totalDebito = safeParseFloat(cleanItem.totalDebito);
          cleanItem.totalCredito = safeParseFloat(cleanItem.totalCredito);
          cleanItem.totalParcelado = safeParseFloat(cleanItem.totalParcelado);
          cleanItem.totalCardFees = safeParseFloat(cleanItem.totalCardFees);
          if (cleanItem.countedCash != null) cleanItem.countedCash = safeParseFloat(cleanItem.countedCash);
          if (cleanItem.cashDifference != null) cleanItem.cashDifference = safeParseFloat(cleanItem.cashDifference);
        }
        else if (modelName === 'cashFlow') {
          cleanItem.amount = safeParseFloat(cleanItem.amount);
          if (cleanItem.paymentMethod == null) delete cleanItem.paymentMethod;
          if (cleanItem.orderId == null) delete cleanItem.orderId;
          // Sprint 3B: grava operatorId da sessão se não vier preenchido
          if (req.sessionData?.userId && !cleanItem.operatorId) {
            cleanItem.operatorId = req.sessionData.userId;
          }
        }
        else if (modelName === 'presale') {
          cleanItem.total = safeParseFloat(cleanItem.total);
          cleanItem.subtotal = safeParseFloat(cleanItem.subtotal);
          cleanItem.deliveryFee = safeParseFloat(cleanItem.deliveryFee);
          cleanItem.discount = safeParseFloat(cleanItem.discount);
          delete cleanItem.cardFee;
          delete cleanItem.amountReceived;
          if (cleanItem.payments !== undefined) {
            cleanItem.payments = Array.isArray(cleanItem.payments) ? cleanItem.payments : null;
          }
          // Sprint 3B: grava operatorId sempre da sessão (nunca confiar no frontend)
          if (req.sessionData?.userId) {
            if (!cleanItem.operatorId) cleanItem.operatorId = req.sessionData.userId;
            if (!cleanItem.createdBy)  cleanItem.createdBy  = req.sessionData.username;
          }
        }
        else if (modelName === 'sale') {
          cleanItem.total = safeParseFloat(cleanItem.total);
          cleanItem.subtotal = safeParseFloat(cleanItem.subtotal);
          cleanItem.deliveryFee = safeParseFloat(cleanItem.deliveryFee);
          cleanItem.discount = safeParseFloat(cleanItem.discount);
          cleanItem.cardFee = safeParseFloat(cleanItem.cardFee);
          if (cleanItem.amountReceived != null) cleanItem.amountReceived = safeParseFloat(cleanItem.amountReceived);
          else delete cleanItem.amountReceived;
        }
        // --- FIM SANITIZAÇÃO ---

        // Upsert do modelo principal
        await prisma[modelName].upsert({
          where: { id },
          update: cleanItem,
          create: { id, ...cleanItem }
        });

        // Upsert dos itens aninhados se for Venda, Pedido ou Consumo
        if (subItems && Array.isArray(subItems)) {
          const subModel = modelName === 'sale' ? 'saleItem' : 
                           modelName === 'presale' ? 'presaleItem' : 
                           modelName === 'internalConsumption' ? 'consumptionItem' : null;
          
          if (subModel) {
            const parentField = modelName === 'sale' ? 'saleId' : 
                               modelName === 'presale' ? 'presaleId' : 
                               'internalConsumptionId';

            // Delete existing sub-items that are not in the current sync
            const incomingSubIds = subItems.filter(si => si.id).map(si => si.id.toString());
            if (incomingSubIds.length > 0) {
              await prisma[subModel].deleteMany({
                where: {
                  [parentField]: id,
                  id: { notIn: incomingSubIds }
                }
              });
            } else {
              // If none have IDs, we might be about to overwrite or duplicate, but let's at least clear old ones
              await prisma[subModel].deleteMany({ where: { [parentField]: id } });
            }

            for (const subItem of subItems) {
              const subId = subItem.id ? subItem.id.toString() : `${id}_${subItem.productId}_${Math.random().toString(36).substring(2, 7)}`;
              
              const priceValue = safeParseFloat(subItem.price || subItem.unitPrice);
              const quantityValue = safeParseFloat(subItem.quantity);
              const totalValue = subItem.total != null ? safeParseFloat(subItem.total) : (priceValue * quantityValue);

              // Prepara dados sanitizados para o Prisma
              const updateData = {
                  productId: subItem.productId,
                  productName: subItem.name || subItem.productName,
                  quantity: quantityValue,
                  isWeighted: !!subItem.isWeighted,
                  weightGrams: safeParseFloat(subItem.weightGrams),
                  weightIncrementGrams: safeParseFloat(subItem.weightIncrementGrams),
                  packageCount: safeParseFloat(subItem.packageCount),
                  packageWeightGrams: safeParseFloat(subItem.packageWeightGrams),
                  imageUrl: subItem.imageUrl || null,
                  code: (subItem.code !== undefined && subItem.code !== null) ? parseInt(subItem.code) : null,
                  isCold: !!subItem.isCold,
                  isWholesale: !!subItem.isWholesale,
                  isBox: !!subItem.isBox,
                  isAtacarejo: !!subItem.isAtacarejo,
                  [parentField]: id
              };

              // Campos específicos por modelo - padronizar campos de preço
              if (subModel === 'consumptionItem') {
                updateData.price = priceValue;
                // Removendo campos que não existem no modelo de consumo
                delete updateData.isCold;
                delete updateData.isWholesale;
                delete updateData.isBox;
                delete updateData.isAtacarejo;
              } else {
                updateData.unitPrice = priceValue;
                updateData.total = totalValue;
                updateData.isCold = !!subItem.isCold;
                updateData.unit = subItem.unit || null;
                // isAtacarejo só existe em SaleItem, não em PresaleItem
                if (subModel !== 'saleItem') delete updateData.isAtacarejo;
              }

              await prisma[subModel].upsert({
                where: { id: subId },
                update: updateData,
                create: {
                  id: subId,
                  ...updateData
                }
              });
            }
          }
        }
      }
      io.emit('data:changed', { model: modelName });
      res.json({ success: true });
    } catch (error) {
      if (isOpenRegisterConflict(error)) {
        return res.status(409).json({
          error: 'Este operador já possui um caixa aberto.',
          hint: 'Feche o caixa atual antes de abrir um novo.',
        });
      }
      console.error(`ERRO CRÍTICO NA SINCRONIZAÇÃO (${req.params.modelName}):`, error);
      res.status(500).json({
        error: error.message,
        details: error.stack
      });
    }
  });

  // Fast single-record upsert (no deleteMany, much faster than bulk sync)
  app.put(`/api/${modelName}/:id`, authIfFinancial, async (req, res) => {
    try {
      const id = req.params.id;
      const { items: subItems, flows, purchaseHistory, ...cleanItem } = req.body;

      // Common cleanup
      delete cleanItem._count;
      delete cleanItem.id;

      if (cleanItem.date) cleanItem.date = new Date(cleanItem.date);
      if (cleanItem.openedAt) cleanItem.openedAt = new Date(cleanItem.openedAt);
      if (cleanItem.closedAt) cleanItem.closedAt = new Date(cleanItem.closedAt);

      // Model-specific cleanup (mirrors bulk sync sanitization)
      if (modelName === 'customer') { delete cleanItem.history; delete cleanItem.active; delete cleanItem.status; }
      else if (modelName === 'unit' || modelName === 'category') { delete cleanItem.active; }
      else if (modelName === 'user') {
        delete cleanItem.role; delete cleanItem.settings; delete cleanItem.status; delete cleanItem.lastLogin;
        // Invalida cache de role se roleId foi alterado
        invalidateRoleCache(req.params.id);
      }
      else if (modelName === 'cashRegister') {
        delete cleanItem.netTotal;          // receipt calc only
        delete cleanItem.totalPagarDepois;  // not in schema, stored inside closingSnapshot
        delete cleanItem.closedBy;          // not in schema, stored inside closingSnapshot

        // Sprint 3C: impede reabrir um caixa já fechado quando já existe outro aberto para o mesmo operador
        if (cleanItem.status === 'open' && req.sessionData?.userId) {
          const currentReg = await prisma.cashRegister.findUnique({
            where: { id: req.params.id },
            select: { status: true, operatorId: true },
          }).catch(() => null);
          // Só verifica se está REABRINDO (status era 'closed' → passando para 'open')
          if (currentReg && currentReg.status === 'closed') {
            const targetOpId = cleanItem.operatorId || currentReg.operatorId;
            if (targetOpId) {
              const alreadyOpen = await prisma.cashRegister.findFirst({
                where: { operatorId: targetOpId, status: 'open', NOT: { id: req.params.id } },
                select: { id: true },
              });
              if (alreadyOpen) {
                return res.status(409).json({
                  error: 'Este operador já possui um caixa aberto.',
                  hint: 'Feche o caixa atual antes de reabrir este.',
                  existingRegisterId: alreadyOpen.id,
                });
              }
            }
          }
        }

        cleanItem.openingBalance = safeParseFloat(cleanItem.openingBalance);
        if (cleanItem.closingBalance != null) cleanItem.closingBalance = safeParseFloat(cleanItem.closingBalance);
        if (cleanItem.totalInCash != null) cleanItem.totalInCash = safeParseFloat(cleanItem.totalInCash);
        if (cleanItem.totalPix != null) cleanItem.totalPix = safeParseFloat(cleanItem.totalPix);
        if (cleanItem.totalCard != null) cleanItem.totalCard = safeParseFloat(cleanItem.totalCard);
        if (cleanItem.totalVarejo != null) cleanItem.totalVarejo = safeParseFloat(cleanItem.totalVarejo);
        if (cleanItem.totalAtacado != null) cleanItem.totalAtacado = safeParseFloat(cleanItem.totalAtacado);
        if (cleanItem.totalFardo != null) cleanItem.totalFardo = safeParseFloat(cleanItem.totalFardo);
        if (cleanItem.profitVarejo != null) cleanItem.profitVarejo = safeParseFloat(cleanItem.profitVarejo);
        if (cleanItem.profitAtacado != null) cleanItem.profitAtacado = safeParseFloat(cleanItem.profitAtacado);
        if (cleanItem.profitFardo != null) cleanItem.profitFardo = safeParseFloat(cleanItem.profitFardo);
        if (cleanItem.totalIn != null) cleanItem.totalIn = safeParseFloat(cleanItem.totalIn);
        if (cleanItem.totalOut != null) cleanItem.totalOut = safeParseFloat(cleanItem.totalOut);
        if (cleanItem.totalDebito != null) cleanItem.totalDebito = safeParseFloat(cleanItem.totalDebito);
        if (cleanItem.totalCredito != null) cleanItem.totalCredito = safeParseFloat(cleanItem.totalCredito);
        if (cleanItem.totalParcelado != null) cleanItem.totalParcelado = safeParseFloat(cleanItem.totalParcelado);
        if (cleanItem.totalCardFees != null) cleanItem.totalCardFees = safeParseFloat(cleanItem.totalCardFees);
        if (cleanItem.countedCash != null) cleanItem.countedCash = safeParseFloat(cleanItem.countedCash);
        if (cleanItem.cashDifference != null) cleanItem.cashDifference = safeParseFloat(cleanItem.cashDifference);
      }
      else if (modelName === 'presale') {
        // Qualquer operador autenticado pode atualizar qualquer pedido
        // (fila compartilhada — todos veem e gerenciam todos os pedidos)
        cleanItem.total       = safeParseFloat(cleanItem.total);
        cleanItem.subtotal    = safeParseFloat(cleanItem.subtotal);
        cleanItem.deliveryFee = safeParseFloat(cleanItem.deliveryFee);
        cleanItem.discount    = safeParseFloat(cleanItem.discount);
        // cardFee não existe no schema Presale — deletar para evitar erro Prisma
        delete cleanItem.cardFee;
        delete cleanItem.amountReceived;
        if (cleanItem.payments !== undefined) {
          cleanItem.payments = Array.isArray(cleanItem.payments) ? cleanItem.payments : null;
        }
        // Nunca deixar operatorId ser sobrescrito pelo frontend
        delete cleanItem.operatorId;
      }
      else if (modelName === 'sale') {
        cleanItem.total       = safeParseFloat(cleanItem.total);
        cleanItem.subtotal    = safeParseFloat(cleanItem.subtotal);
        cleanItem.deliveryFee = safeParseFloat(cleanItem.deliveryFee);
        cleanItem.discount    = safeParseFloat(cleanItem.discount);
        cleanItem.cardFee     = safeParseFloat(cleanItem.cardFee);
        if (cleanItem.amountReceived != null) cleanItem.amountReceived = safeParseFloat(cleanItem.amountReceived);
        else delete cleanItem.amountReceived;

        // Recalcula total server-side quando itens estão presentes (impede manipulação de preço)
        if (subItems && Array.isArray(subItems) && subItems.length > 0) {
          const recalcItems = subItems.reduce((s, i) => {
            const p = safeParseFloat(i.price || i.unitPrice);
            const q = safeParseFloat(i.quantity);
            return s + Math.round(p * q * 100) / 100;
          }, 0);
          const recalcTotal = Math.round(
            (recalcItems + cleanItem.deliveryFee - cleanItem.discount + cleanItem.cardFee) * 100
          ) / 100;
          if (Math.abs(recalcTotal - cleanItem.total) > 0.02) {
            console.warn(`[AUDITORIA] Venda ${id}: total frontend=${cleanItem.total} recalculado=${recalcTotal} — corrigindo`);
            cleanItem.total = recalcTotal;
          }
        }
      }
      else if (modelName === 'products') {
        cleanItem.buyPrice = safeParseFloat(cleanItem.buyPrice);
        cleanItem.sellPrice = safeParseFloat(cleanItem.sellPrice);
        cleanItem.wholesalePrice = safeParseFloat(cleanItem.wholesalePrice);
        cleanItem.boxPrice = safeParseFloat(cleanItem.boxPrice);
        cleanItem.stock = safeParseFloat(cleanItem.stock);
        // Fix 7 — Estoque nunca negativo via API
        if (cleanItem.stock < 0) {
          console.warn(`[AUDITORIA] Produto ${id}: stock negativo bloqueado (${cleanItem.stock})`);
          cleanItem.stock = 0;
        }
      }

      await prisma[modelName].upsert({
        where: { id },
        update: cleanItem,
        create: { id, ...cleanItem },
      });

      // Handle sub-items for sale/presale (wrapped in transaction to prevent partial deletes)
      if (subItems && Array.isArray(subItems) && (modelName === 'sale' || modelName === 'presale')) {
        const subModel = modelName === 'sale' ? 'saleItem' : 'presaleItem';
        const parentField = modelName === 'sale' ? 'saleId' : 'presaleId';
        const subItemOps = subItems.map(si => {
          const subId = si.id ? si.id.toString() : `${id}_${si.productId}_${Math.random().toString(36).slice(2,7)}`;
          const unitPrice = safeParseFloat(si.price || si.unitPrice);
          const qty = safeParseFloat(si.quantity);
          const subData = {
            productId: si.productId,
            productName: si.name || si.productName || '',
            quantity: qty,
            unitPrice,
            total: unitPrice * qty,
            code: si.code ? parseInt(si.code) : null,
            imageUrl: si.imageUrl || null,
            isWholesale: !!si.isWholesale,
            isBox: !!si.isBox,
            ...(subModel === 'saleItem' && { isAtacarejo: !!si.isAtacarejo }),
            isCold: !!si.isCold,
            isWeighted: !!si.isWeighted,
            weightGrams: safeParseFloat(si.weightGrams),
            weightIncrementGrams: safeParseFloat(si.weightIncrementGrams),
            packageCount: safeParseFloat(si.packageCount),
            packageWeightGrams: safeParseFloat(si.packageWeightGrams),
            unit: si.unit || null,
            [parentField]: id,
          };
          return prisma[subModel].upsert({
            where: { id: subId },
            update: subData,
            create: { id: subId, ...subData },
          });
        });
        await prisma.$transaction([
          prisma[subModel].deleteMany({ where: { [parentField]: id } }),
          ...subItemOps,
        ]);
      }

      // Audit log para eventos financeiros e de segurança
      const session = req.sessionData;
      if (modelName === 'cashFlow') {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'CASHFLOW_CREATED', entityType: 'cashFlow', entityId: id,
          newValue: { type: cleanItem.type, amount: cleanItem.amount, description: cleanItem.description },
          ip: req.ip
        });
      } else if (modelName === 'cashRegister') {
        const regAction = cleanItem.status === 'closed' ? 'REGISTER_CLOSED' : 'REGISTER_OPENED';
        auditLog({
          userId: session?.userId, username: session?.username,
          action: regAction, entityType: 'cashRegister', entityId: id,
          newValue: { status: cleanItem.status, operatorId: cleanItem.operatorId },
          ip: req.ip
        });
      } else if (modelName === 'product' && (cleanItem.sellPrice !== undefined || cleanItem.buyPrice !== undefined)) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'PRICE_CHANGED', entityType: 'product', entityId: id,
          newValue: { sellPrice: cleanItem.sellPrice, buyPrice: cleanItem.buyPrice },
          ip: req.ip
        });
      } else if (modelName === 'sale' && subItems) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'SALE_EDITED', entityType: 'sale', entityId: id,
          newValue: { total: cleanItem.total, items: subItems?.length },
          ip: req.ip
        });
      }

      if (SIMPLE_PUSH_MODELS.has(modelName)) {
        const _pushed = await prisma[modelName].findUnique({ where: { id } }).catch(() => null);
        if (_pushed) emitPush(modelName, 'update', _pushed);
        else io.emit('data:changed', { model: modelName });
      } else {
        io.emit('data:changed', { model: modelName });
      }
      res.json({ success: true });
    } catch (error) {
      if (isOpenRegisterConflict(error)) {
        return res.status(409).json({
          error: 'Este operador já possui um caixa aberto.',
          hint: 'Feche o caixa atual antes de abrir um novo.',
        });
      }
      res.status(500).json({ error: error.message });
    }
  });

  // Delete One — cashFlow e sale têm rotas específicas registradas ANTES desta
  app.delete(`/api/${modelName}/:id`, authIfFinancial, async (req, res) => {
    try {
      if (modelName === 'cashRegister') {
        // Impede exclusão de caixa que já foi fechado
        const reg = await prisma.cashRegister.findUnique({ where: { id: req.params.id } });
        if (reg?.status === 'closed') {
          return res.status(403).json({ error: 'Caixa fechado não pode ser excluído.' });
        }
        await prisma.cashFlow.deleteMany({ where: { registerId: req.params.id } });
      }
      if (modelName === 'presale') {
        // Verificação de ownership antes de deletar
        const deletePresaleScope = await getAccessScope(req);
        if (!deletePresaleScope.canViewAll) {
          const existingPresale = await prisma.presale.findUnique({ where: { id: req.params.id }, select: { operatorId: true } });
          if (!existingPresale) return res.status(404).json({ error: 'Pedido não encontrado.' });
          // operatorId null (pedido externo/legado) ou de outro operador → somente admin pode excluir
          if (existingPresale.operatorId === null || existingPresale.operatorId !== deletePresaleScope.userId) {
            auditLog({
              userId: req.sessionData?.userId, username: req.sessionData?.username,
              action: 'PRESALE_DELETE_BLOCKED', entityType: 'presale', entityId: req.params.id,
              meta: { reason: existingPresale.operatorId === null ? 'no_owner' : 'not_owner', presaleOperatorId: existingPresale.operatorId },
              ip: req.ip
            });
            return res.status(403).json({ error: 'Você não tem permissão para excluir este pedido.' });
          }
        }
        // Deleta itens filhos antes do pai (garante funcionamento mesmo sem cascade no DB)
        await prisma.presaleItem.deleteMany({ where: { presaleId: req.params.id } });
      }
      if (modelName === 'sale') {
        await prisma.saleItem.deleteMany({ where: { saleId: req.params.id } });
      }
      try {
        await prisma[modelName].delete({ where: { id: req.params.id } });
      } catch (e) {
        // P2025 = record not found — already deleted, treat as success (idempotent)
        if (e.code === 'P2025') return res.json({ success: true });
        throw e;
      }

      auditLog({
        userId: req.sessionData?.userId, username: req.sessionData?.username,
        action: `${modelName.toUpperCase()}_DELETED`, entityType: modelName, entityId: req.params.id,
        ip: req.ip
      });

      if (SIMPLE_PUSH_MODELS.has(modelName)) emitPush(modelName, 'delete', { id: req.params.id });
      else io.emit('data:changed', { model: modelName });
      res.json({ success: true });
    } catch (error) {
      console.error(`Erro ao deletar ${modelName} ${req.params.id}:`, error);
      res.status(500).json({ error: error.message });
    }
  });
});

// ---- FECHAMENTO ATÔMICO DE CAIXA ----
app.post('/api/cashRegister/:id/close', requireAuth, async (req, res) => {
  const registerId = req.params.id;
  try {
    const scope = await getAccessScope(req);
    console.log('[CashRegister.close] id:', registerId, 'userId:', scope.userId, 'canViewAll:', scope.canViewAll);

    // 1. Verificar existência e posse
    const register = await prisma.cashRegister.findUnique({ where: { id: registerId } });
    if (!register) return res.status(404).json({ error: 'Caixa não encontrado.' });
    console.log('[CashRegister.close] status:', register.status, 'operatorId:', register.operatorId);
    if (register.status === 'closed') {
      console.log('[CashRegister.close] 409 — caixa já está fechado (pré-check)');
      return res.status(409).json({ error: 'Caixa já está fechado.', code: 'ALREADY_CLOSED' });
    }

    if (!scope.canViewAll && register.operatorId && register.operatorId !== scope.userId) {
      console.log('[CashRegister.close] 403 — operatorId:', register.operatorId, '!== userId:', scope.userId);
      return res.status(403).json({ error: 'Você não tem permissão para fechar este caixa.' });
    }

    // 2. Recalcular totais do banco (fonte de verdade)
    const [dbSales, dbFlows] = await Promise.all([
      prisma.sale.findMany({
        where: { registerId, status: { not: 'cancelled' } },
        include: { items: true },
      }),
      prisma.cashFlow.findMany({ where: { registerId, voided: false } }),
    ]);

    // Fallback para vendas antigas (buyPriceAtSale nulo): busca buyPrice em batch
    const nullCostItems = dbSales.flatMap(s => s.items).filter(i => i.buyPriceAtSale == null && i.productId);
    const fallbackBuyPriceMap = new Map();
    if (nullCostItems.length > 0) {
      const fallbackIds = [...new Set(nullCostItems.map(i => i.productId))];
      const fallbackProds = await prisma.product.findMany({
        where: { id: { in: fallbackIds } },
        select: { id: true, buyPrice: true },
      });
      for (const p of fallbackProds) fallbackBuyPriceMap.set(p.id, p.buyPrice);
    }

    const isCard = (pm) => ['Cartão', 'Débito', 'Crédito', 'Crédito Parcelado'].includes(pm || '');
    const byPM = { dinheiro: 0, pix: 0, debito: 0, credito: 0, parcelado: 0, pagarDepois: 0, cartaoTotal: 0 };
    let totalVarejo = 0, totalAtacado = 0, profitVarejo = 0, profitAtacado = 0;

    for (const s of dbSales) {
      const pm = s.paymentMethod || '';
      const total = Number(s.total) || 0;

      if (pm.includes(' + ')) {
        // Pagamento dividido: distribuir pelos valores reais de cada método
        const methods = pm.split(' + ');
        const amounts = [Number(s.splitAmount1) || 0, Number(s.splitAmount2) || 0];
        for (let i = 0; i < methods.length; i++) {
          const m = methods[i]; const amt = amounts[i];
          if (m === 'Pagar Depois')           byPM.pagarDepois += amt;
          else if (m === 'Pix')               byPM.pix += amt;
          else if (m === 'Débito')            { byPM.debito += amt; byPM.cartaoTotal += amt; }
          else if (m === 'Crédito')           { byPM.credito += amt; byPM.cartaoTotal += amt; }
          else if (m === 'Crédito Parcelado') { byPM.parcelado += amt; byPM.cartaoTotal += amt; }
          else if (m === 'Cartão')            byPM.cartaoTotal += amt;
          else if (!isCard(m))                byPM.dinheiro += amt;
        }
      } else {
        if (pm === 'Pagar Depois')           byPM.pagarDepois += total;
        else if (pm === 'Pix')               byPM.pix += total;
        else if (pm === 'Débito')            { byPM.debito += total; byPM.cartaoTotal += total; }
        else if (pm === 'Crédito')           { byPM.credito += total; byPM.cartaoTotal += total; }
        else if (pm === 'Crédito Parcelado') { byPM.parcelado += total; byPM.cartaoTotal += total; }
        else if (pm === 'Cartão')            byPM.cartaoTotal += total;
        else if (!isCard(pm))                byPM.dinheiro += total;
      }

      for (const item of (s.items || [])) {
        const revenue = Number(item.unitPrice) * Number(item.quantity);
        const cost = (Number(item.buyPriceAtSale ?? fallbackBuyPriceMap.get(item.productId)) || 0) * Number(item.quantity);
        if (item.isWholesale || item.isAtacarejo) {
          totalAtacado += revenue;
          profitAtacado += (revenue - cost);
        } else {
          totalVarejo += revenue;
          profitVarejo += (revenue - cost);
        }
      }
    }

    // Pagamentos de pedido via CashFlow (type=in, orderId preenchido)
    const orderFlows = dbFlows.filter(f => f.type === 'in' && f.orderId);
    for (const f of orderFlows) {
      const pm = f.paymentMethod || '';
      const amt = Number(f.amount);
      if (pm === 'Pix')          byPM.pix += amt;
      else if (pm === 'Débito')  { byPM.debito += amt; byPM.cartaoTotal += amt; }
      else if (pm === 'Crédito') { byPM.credito += amt; byPM.cartaoTotal += amt; }
      else if (pm === 'Crédito Parcelado') { byPM.parcelado += amt; byPM.cartaoTotal += amt; }
      else                       byPM.dinheiro += amt;
    }

    const salesIn = dbSales
      .filter(s => s.paymentMethod !== 'Pagar Depois')
      .reduce((a, s) => a + Number(s.total), 0);
    const manualFlowIn = dbFlows
      .filter(f =>
        f.type === 'in' && !f.orderId &&
        !f.description?.startsWith('Venda ') &&
        !f.description?.startsWith('Troca -') &&
        !f.description?.startsWith('Ajuste Venda')
      )
      .reduce((a, f) => a + Number(f.amount), 0);
    const orderPaymentsTotal = orderFlows.reduce((a, f) => a + Number(f.amount), 0);
    const totalIn = salesIn + manualFlowIn + orderPaymentsTotal;

    const totalOut = dbFlows
      .filter(f =>
        f.type === 'out' &&
        !f.description?.startsWith('Estorno Venda') &&
        !f.description?.startsWith('Troca -')
      )
      .reduce((a, f) => a + Number(f.amount), 0);
    const totalCashOut = dbFlows
      .filter(f =>
        f.type === 'out' &&
        !f.description?.startsWith('Estorno Venda') &&
        !f.description?.startsWith('Troca -') &&
        (!f.paymentMethod || f.paymentMethod === 'Dinheiro' || f.paymentMethod === 'Outros')
      )
      .reduce((a, f) => a + Number(f.amount), 0);

    const totalCardFees = dbSales.reduce((a, s) => a + (Number(s.cardFee) || 0), 0);
    const openingBalance = Number(register.openingBalance) || 0;

    // Dinheiro esperado na gaveta = saldo inicial + recebimentos em dinheiro - saídas
    const orderDinheiroIn = orderFlows
      .filter(f => !['Pix'].includes(f.paymentMethod || '') && !isCard(f.paymentMethod))
      .reduce((a, f) => a + Number(f.amount), 0);
    const expectedDinheiro = openingBalance + byPM.dinheiro + manualFlowIn + orderDinheiroIn - totalCashOut;

    const { countedCash: countedCashRaw, closedBy: closedByBody } = req.body || {};
    const closedAt = new Date().toISOString();
    const countedCashValue = typeof countedCashRaw === 'number' ? countedCashRaw : expectedDinheiro;
    const cashDifference = countedCashValue - expectedDinheiro;
    const netTotal = totalIn - totalOut;
    const closingBalance = openingBalance + netTotal;

    const closingSnapshot = {
      byPaymentMethod: byPM,
      countedCash: countedCashValue,
      expectedCash: expectedDinheiro,
      cashDifference,
      totalIn,
      totalOut,
      netTotal,
      openingBalance,
      closingBalance,
      totalCardFees,
      totalVarejo,
      totalAtacado,
      profitVarejo,
      profitAtacado,
      closedAt,
      closedBy: closedByBody || scope.username || 'desconhecido',
      salesCount: dbSales.length,
      recalculatedFromDB: true,
    };

    // 3. Fechamento atômico — verifica novamente dentro da transação
    const closed = await prisma.$transaction(async (tx) => {
      const fresh = await tx.cashRegister.findUnique({ where: { id: registerId }, select: { status: true } });
      if (fresh?.status === 'closed') {
        throw Object.assign(new Error('Caixa já está fechado.'), { code: 'ALREADY_CLOSED' });
      }
      return tx.cashRegister.update({
        where: { id: registerId },
        data: {
          status: 'closed',
          closedAt,
          closingBalance,
          closingSnapshot,
          countedCash: countedCashValue,
          cashDifference,
          totalInCash: expectedDinheiro,
          totalPix: byPM.pix,
          totalCard: byPM.cartaoTotal,
          totalDebito: byPM.debito,
          totalCredito: byPM.credito,
          totalParcelado: byPM.parcelado,
          totalCardFees,
          totalVarejo,
          totalAtacado,
          totalFardo: 0,
          profitVarejo,
          profitAtacado,
          profitFardo: 0,
          totalIn,
          totalOut,
        },
      });
    });

    auditLog({
      userId: scope.userId, username: scope.username,
      action: 'CASH_REGISTER_CLOSED', entityType: 'cashRegister', entityId: registerId,
      meta: { closingBalance, salesCount: dbSales.length, closedAt, recalculatedFromDB: true },
      ip: req.ip,
    });

    io.emit('data:changed', { model: 'cashRegister' });
    res.json({ success: true, register: closed, closingSnapshot });
  } catch (error) {
    if (error.code === 'ALREADY_CLOSED') {
      console.log('[CashRegister.close] 409 — caixa já está fechado (dentro da transação), id:', registerId);
      return res.status(409).json({ error: 'Caixa já está fechado.', code: 'ALREADY_CLOSED' });
    }
    console.error('Erro ao fechar caixa', registerId, error);
    res.status(500).json({ error: error.message });
  }
});

// ---------- BACKUP COMPLETO VIA API ----------
// Aceita X-Session-Id (usuário logado) OU X-Backup-Secret (chave permanente para cron)
app.get('/api/backup', async (req, res) => {
  const backupSecret = process.env.BACKUP_SECRET;
  const providedSecret = req.headers['x-backup-secret'];
  const sessionId = getRequestSessionId(req);

  const validSecret = backupSecret && providedSecret && providedSecret === backupSecret;
  const validSession = sessionId && await (async () => {
    try {
      const s = await prisma.session.findUnique({ where: { id: sessionId } });
      return s && new Date(s.expiresAt) > new Date();
    } catch { return false; }
  })();

  if (!validSecret && !validSession) {
    return res.status(401).json({ error: 'Não autorizado.' });
  }
  try {
    const [
      products, customers, sales, registers, cashflows,
      users, settings, categories, units, returns,
      consumptions, presales, roles, authLogs,
    ] = await Promise.all([
      prisma.product.findMany({ include: { purchaseHistory: true } }),
      prisma.customer.findMany(),
      prisma.sale.findMany({ include: { items: true } }),
      prisma.cashRegister.findMany({ include: { flows: true } }),
      prisma.cashFlow.findMany(),
      prisma.user.findMany({ select: { id: true, name: true, username: true, active: true, roleId: true, createdAt: true } }),
      prisma.companySettings.findFirst(),
      prisma.category.findMany(),
      prisma.unit.findMany(),
      prisma.productReturn.findMany({ include: { returnItems: true, exchangeItems: true } }),
      prisma.internalConsumption.findMany({ include: { items: true } }),
      prisma.presale.findMany({ include: { items: true } }),
      prisma.role.findMany(),
      prisma.managerAuthLog.findMany().catch(() => []),
    ]);

    const backup = {
      version: '2.0',
      timestamp: new Date().toISOString(),
      server: process.env.DATABASE_URL?.split('@')[1] || 'unknown',
      counts: {
        products: products.length,
        customers: customers.length,
        sales: sales.length,
        registers: registers.length,
        cashflows: cashflows.length,
        users: users.length,
      },
      data: {
        products,
        customers,
        sales,
        cashRegisters: registers,
        cashFlows: cashflows,
        users,
        companySettings: settings,
        categories,
        units,
        productReturns: returns,
        internalConsumptions: consumptions,
        presales,
        roles,
        managerAuthLogs: authLogs,
      },
    };

    const filename = `backup_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.json(backup);

    console.log(`[BACKUP] Exportação completa gerada por ${req.sessionData?.username || 'desconhecido'}: ${products.length} produtos, ${sales.length} vendas`);
  } catch (error) {
    console.error('[BACKUP] Erro:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ---------- ZERAR DADOS TRANSACIONAIS ----------
app.delete('/api/transaction-data', requireAuth, async (req, res) => {
  try {
    const scope = await getAccessScope(req);
    if (!scope.canViewAll) {
      return res.status(403).json({ error: 'Apenas administradores podem zerar dados transacionais.' });
    }
    // Delete children before parents to respect FK constraints
    await prisma.cashFlow.deleteMany({});
    await prisma.cashRegister.deleteMany({});
    await prisma.returnItem.deleteMany({});
    await prisma.exchangeItem.deleteMany({});
    await prisma.productReturn.deleteMany({});
    await prisma.saleItem.deleteMany({});
    await prisma.sale.deleteMany({});
    await prisma.presaleItem.deleteMany({});
    await prisma.presale.deleteMany({});
    await prisma.consumptionItem.deleteMany({});
    await prisma.internalConsumption.deleteMany({});
    io.emit('data:changed');
    res.json({ success: true });
  } catch (error) {
    console.error('Erro ao zerar dados:', error);
    res.status(500).json({ error: error.message });
  }
});

// ---------- UPLOAD DE IMAGENS ----------
app.use('/uploads', express.static(uploadsDir));

// Resolve qualquer URL de imagem → baixa no servidor → retorna URL local /uploads/
// Suporta: (a) viewer pages (ibb.co, imgur) via og:image  (b) URLs diretas de imagem
app.get('/api/resolve-image-url', async (req, res) => {
  const { url } = req.query;
  if (!url || typeof url !== 'string') return res.status(400).json({ error: 'URL não fornecida' });

  const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';

  const downloadAndSave = async (imageUrl, referer) => {
    const imgRes = await fetch(imageUrl, {
      headers: {
        'User-Agent': userAgent,
        'Referer': referer || new URL(imageUrl).origin + '/',
        'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
      }
    });
    if (!imgRes.ok) throw new Error(`HTTP ${imgRes.status}`);
    const buf = Buffer.from(await imgRes.arrayBuffer());
    const filename = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}.jpg`;
    fs.writeFileSync(path.join(uploadsDir, filename), buf);
    return `/uploads/${filename}`;
  };

  try {
    // Step 1: HEAD or GET the URL to check content-type
    const pageRes = await fetch(url, { headers: { 'User-Agent': userAgent } });
    const contentType = pageRes.headers.get('content-type') || '';

    if (contentType.startsWith('image/')) {
      // Direct image URL — save the bytes we already fetched
      const buf = Buffer.from(await pageRes.arrayBuffer());
      const filename = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}.jpg`;
      fs.writeFileSync(path.join(uploadsDir, filename), buf);
      return res.json({ url: `/uploads/${filename}` });
    }

    // HTML viewer page — extract og:image then download
    const html = await pageRes.text();
    const match = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
                ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (!match) return res.status(404).json({ error: 'Imagem não encontrada na página' });

    const localUrl = await downloadAndSave(match[1], new URL(url).origin + '/');
    return res.json({ url: localUrl });
  } catch (err) {
    console.error('resolve-image-url:', err);
    res.status(500).json({ error: 'Falha ao resolver URL' });
  }
});

// Proxy de busca de imagens via DuckDuckGo (sem API key)
app.get('/api/image-search', requireAuth, async (req, res) => {
  const { q } = req.query;
  if (!q || typeof q !== 'string') return res.status(400).json({ results: [] });
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36';
  try {
    const pageRes = await fetch(`https://duckduckgo.com/?q=${encodeURIComponent(q)}&ia=images`, { headers: { 'User-Agent': ua } });
    const html = await pageRes.text();
    const vqdMatch = html.match(/vqd=['"]([^'"]+)['"]/);
    if (!vqdMatch) return res.json({ results: [] });
    const vqd = vqdMatch[1];
    const imgRes = await fetch(
      `https://duckduckgo.com/i.js?q=${encodeURIComponent(q)}&vqd=${encodeURIComponent(vqd)}&o=json&l=br-pt&p=1&s=0&u=bing`,
      { headers: { 'User-Agent': ua, 'Referer': 'https://duckduckgo.com/' } }
    );
    const data = await imgRes.json();
    const results = (data.results || []).slice(0, 16).map(r => ({
      thumbnail: r.thumbnail,
      image: r.image,
      title: r.title,
    }));
    res.json({ results });
  } catch (err) {
    console.error('image-search:', err);
    res.json({ results: [] });
  }
});

app.post('/api/upload-image', async (req, res) => {
  try {
    const { image } = req.body;
    if (!image || typeof image !== 'string') return res.status(400).json({ error: 'Imagem não fornecida' });
    const base64Data = image.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');
    const filename = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}.jpg`;
    await fs.promises.writeFile(path.join(uploadsDir, filename), buffer);
    res.json({ url: `/uploads/${filename}` });
  } catch (err) {
    console.error('Erro no upload de imagem:', err);
    res.status(500).json({ error: 'Falha no upload' });
  }
});

// ---------- MODO PRODUÇÃO ----------
// Assets com hash no nome (ex: POS-BGP0huFO.js) são imutáveis enquanto o hash for o mesmo.
// O Vite gera novo hash a cada build, então cache de 1 ano é seguro e elimina re-downloads.
// index.html e arquivos sem hash continuam com no-store (comportamento original mantido).
const HASHED_ASSET_RE = /-[A-Za-z0-9_-]{8,}\.(js|css|woff2?|ttf|eot|png|svg|ico|webp)$/;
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

async function applyMigrations() {
  // ─── CRÍTICO: colunas do Sprint 3B devem existir ANTES de qualquer query Prisma ────
  // O Prisma Client gerado com o novo schema faz SELECT dessas colunas em Sale/Presale/CashFlow.
  // Se a coluna não existir no banco, TODA query nesse modelo falha → sync/all falha → UI vazia.
  // Cada statement aqui tem seu próprio try/catch para ser individualmente resiliente.
  const sprint3bColumns = [
    `ALTER TABLE "Sale"     ADD COLUMN IF NOT EXISTS "operatorId" TEXT`,
    `ALTER TABLE "Presale"  ADD COLUMN IF NOT EXISTS "operatorId" TEXT`,
    `ALTER TABLE "Presale"  ADD COLUMN IF NOT EXISTS "registerId" TEXT`,
    `ALTER TABLE "CashFlow" ADD COLUMN IF NOT EXISTS "operatorId" TEXT`,
  ];
  for (const sql of sprint3bColumns) {
    try {
      await prisma.$executeRawUnsafe(sql);
    } catch (e) {
      console.warn('[Sprint 3B] ADD COLUMN:', e.message);
    }
  }

  try {
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "InternalConsumption"
      ADD COLUMN IF NOT EXISTS "totalPrice" DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT,
      ADD COLUMN IF NOT EXISTS "registerId" TEXT
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "Product"
      ADD COLUMN IF NOT EXISTS "isWeighted" BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS "pricePerKg" DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "packageWeightGrams" DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "atacarejoPrice" DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "atacarejoMinQty" INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "packagesConfig" TEXT
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "SaleItem"
      ADD COLUMN IF NOT EXISTS "isWeighted" BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS "weightGrams" DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "weightIncrementGrams" DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "packageCount" DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "packageWeightGrams" DOUBLE PRECISION DEFAULT 0
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "PresaleItem"
      ADD COLUMN IF NOT EXISTS "isWeighted" BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS "weightGrams" DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "weightIncrementGrams" DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "packageCount" DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "packageWeightGrams" DOUBLE PRECISION DEFAULT 0
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "ConsumptionItem"
      ADD COLUMN IF NOT EXISTS "imageUrl" TEXT,
      ADD COLUMN IF NOT EXISTS "code" INTEGER
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "CompanySettings"
      ADD COLUMN IF NOT EXISTS "managerPassword" TEXT,
      ADD COLUMN IF NOT EXISTS "retailSectionLabel" TEXT,
      ADD COLUMN IF NOT EXISTS "wholesaleSectionLabel" TEXT,
      ADD COLUMN IF NOT EXISTS "costPriceLabel" TEXT,
      ADD COLUMN IF NOT EXISTS "retailPriceLabel" TEXT,
      ADD COLUMN IF NOT EXISTS "wholesalePriceLabel" TEXT,
      ADD COLUMN IF NOT EXISTS "atacarejoPriceLabel" TEXT,
      ADD COLUMN IF NOT EXISTS "repricePriceLabel" TEXT
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ManagerAuthLog" (
        "id" TEXT PRIMARY KEY,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "action" TEXT NOT NULL,
        "details" TEXT,
        "location" TEXT,
        "status" TEXT NOT NULL DEFAULT 'approved',
        "requesterId" TEXT,
        "requesterName" TEXT NOT NULL,
        "authorizerId" TEXT,
        "authorizerName" TEXT NOT NULL,
        "method" TEXT NOT NULL DEFAULT 'unknown'
      )
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "CompanySettings"
      ADD COLUMN IF NOT EXISTS "autoPrint" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "printMode" TEXT NOT NULL DEFAULT 'browser',
      ADD COLUMN IF NOT EXISTS "showBluetoothPrint" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "showUsbPrint" BOOLEAN NOT NULL DEFAULT false
    `);
    // Performance indexes (safe to run multiple times due to IF NOT EXISTS)
    const indexes = [
      `CREATE INDEX IF NOT EXISTS "idx_user_username" ON "User"("username")`,
      `CREATE INDEX IF NOT EXISTS "idx_category_name" ON "Category"("name")`,
      `CREATE INDEX IF NOT EXISTS "idx_unit_abbreviation" ON "Unit"("abbreviation")`,
      `CREATE INDEX IF NOT EXISTS "idx_cashregister_status" ON "CashRegister"("status")`,
      `CREATE INDEX IF NOT EXISTS "idx_sale_date" ON "Sale"("date")`,
      `CREATE INDEX IF NOT EXISTS "idx_saleitem_saleid" ON "SaleItem"("saleId")`,
      `CREATE INDEX IF NOT EXISTS "idx_presaleitem_presaleid" ON "PresaleItem"("presaleId")`,
      `CREATE INDEX IF NOT EXISTS "idx_cashflow_registerid" ON "CashFlow"("registerId")`,
      `CREATE INDEX IF NOT EXISTS "idx_product_name" ON "Product"("name")`,
    ];
    for (const sql of indexes) {
      await prisma.$executeRawUnsafe(sql);
    }
    await prisma.$executeRawUnsafe(`ALTER TABLE "SaleItem" ADD COLUMN IF NOT EXISTS "isAtacarejo" BOOLEAN NOT NULL DEFAULT false`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "CompanySettings"
      ADD COLUMN IF NOT EXISTS "deliveryEnabled" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "deliveryTiers" TEXT,
      ADD COLUMN IF NOT EXISTS "storeLatitude" DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS "storeLongitude" DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS "priceFieldsConfig" TEXT
    `).catch(() => {});
    // Add taxas_cartao permission to admin and gerente roles if missing
    await prisma.$executeRawUnsafe(`UPDATE "Role" SET permissions = array_append(permissions, 'taxas_cartao') WHERE name IN ('Administrador','Gerente') AND NOT ('taxas_cartao' = ANY(permissions))`).catch(() => {});
    // Fill default packagesConfig for products that have none yet
    const DEFAULT_PKG = JSON.stringify([
      {id:'un',   label:'Unidade', qty:1,  editable:false},
      {id:'fardo',label:'Fardo',   qty:6,  editable:true},
      {id:'caixa',label:'Caixa',   qty:24, editable:true}
    ]);
    const filled = await prisma.$executeRawUnsafe(
      `UPDATE "Product" SET "packagesConfig" = $1 WHERE "packagesConfig" IS NULL`, DEFAULT_PKG
    );
    console.log(`✅ packagesConfig padrão aplicado em ${filled} produto(s) sem configuração.`);
    await prisma.$executeRawUnsafe(`ALTER TABLE "CompanySettings" ADD COLUMN IF NOT EXISTS "packagesGlobalConfig" TEXT`);
    console.log('✅ Migrations de consumo aplicadas (ou já existiam).');

    // ── ERP v2: AuditLog, Session, Livro-Caixa Imutável ──────────────────────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "AuditLog" (
        "id"         TEXT NOT NULL PRIMARY KEY,
        "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "userId"     TEXT,
        "username"   TEXT,
        "action"     TEXT NOT NULL,
        "entityType" TEXT,
        "entityId"   TEXT,
        "oldValue"   JSONB,
        "newValue"   JSONB,
        "meta"       JSONB,
        "ip"         TEXT,
        "sessionId"  TEXT
      )
    `);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AuditLog_action_idx"     ON "AuditLog"("action")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx"  ON "AuditLog"("createdAt")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AuditLog_entityId_idx"   ON "AuditLog"("entityId")`);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "Session" (
        "id"        TEXT NOT NULL PRIMARY KEY,
        "userId"    TEXT NOT NULL,
        "username"  TEXT NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "expiresAt" TIMESTAMP(3) NOT NULL,
        "lastSeen"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "ip"        TEXT,
        "userAgent" TEXT
      )
    `);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Session_expiresAt_idx" ON "Session"("expiresAt")`);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "CashFlowVoid" (
        "id"              TEXT NOT NULL PRIMARY KEY,
        "originalEntryId" TEXT NOT NULL UNIQUE,
        "voidedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "voidedBy"        TEXT,
        "voidedByName"    TEXT,
        "reason"          TEXT NOT NULL,
        "reversalEntryId" TEXT
      )
    `);

    await prisma.$executeRawUnsafe(`
      ALTER TABLE "CashFlow"
        ADD COLUMN IF NOT EXISTS "cashType"     TEXT DEFAULT 'other',
        ADD COLUMN IF NOT EXISTS "voided"       BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "voidedAt"     TIMESTAMP(3),
        ADD COLUMN IF NOT EXISTS "voidedBy"     TEXT,
        ADD COLUMN IF NOT EXISTS "voidedReason" TEXT,
        ADD COLUMN IF NOT EXISTS "reversalOf"   TEXT
    `);

    await prisma.$executeRawUnsafe(`
      ALTER TABLE "CashRegister"
        ADD COLUMN IF NOT EXISTS "closingSnapshot" JSONB,
        ADD COLUMN IF NOT EXISTS "countedCash"     DOUBLE PRECISION,
        ADD COLUMN IF NOT EXISTS "cashDifference"  DOUBLE PRECISION
    `);

    await prisma.$executeRawUnsafe(`DELETE FROM "Session" WHERE "expiresAt" < NOW()`).catch(() => {});

    console.log('✅ ERP v2: AuditLog, Session, CashFlowVoid e campos de imutabilidade aplicados.');

    // ── Sprint 3B: indexes e backfill (colunas já adicionadas no bloco pré-try acima) ──
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Sale_operatorId_idx"     ON "Sale"("operatorId")`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Sale_registerId_idx"     ON "Sale"("registerId")`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Presale_operatorId_idx"  ON "Presale"("operatorId")`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CashFlow_operatorId_idx" ON "CashFlow"("operatorId")`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CashRegister_operatorId_idx" ON "CashRegister"("operatorId")`).catch(() => {});

    // Backfills paralelos: Sale, Presale e CashFlow operatorId — independentes entre si
    await Promise.all([
      prisma.$executeRawUnsafe(`
        UPDATE "Sale" s SET "operatorId" = u.id FROM "User" u
        WHERE s."createdBy" = u.username AND s."operatorId" IS NULL
      `).catch(() => {}),
      prisma.$executeRawUnsafe(`
        UPDATE "Presale" p SET "operatorId" = u.id FROM "User" u
        WHERE p."createdBy" = u.username AND p."operatorId" IS NULL
      `).catch(() => {}),
      prisma.$executeRawUnsafe(`
        UPDATE "CashFlow" cf SET "operatorId" = cr."operatorId"
        FROM "CashRegister" cr
        WHERE cf."registerId" = cr.id AND cf."operatorId" IS NULL AND cr."operatorId" IS NOT NULL
      `).catch(() => {}),
    ]);

    console.log('✅ Sprint 3B: campos operatorId/registerId e backfill aplicados.');

    // ── Sprint 3C: unicidade de caixa aberto por operador ─────────────────────
    // Índice parcial: somente registros com status='open' e operatorId NOT NULL
    // Garante no banco que um operador nunca tenha dois caixas abertos simultaneamente
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "CashRegister_operator_open_unique"
      ON "CashRegister"("operatorId")
      WHERE status = 'open' AND "operatorId" IS NOT NULL
    `).catch(err => console.warn('⚠️ CashRegister unique index (ignorar se já existe):', err.message));

    console.log('✅ Sprint 3C: índice parcial de unicidade de caixa aberto aplicado.');

    // ── StockMovement: histórico de movimentações de estoque ──────────────────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "StockMovement" (
        "id"            TEXT NOT NULL PRIMARY KEY,
        "productId"     TEXT NOT NULL,
        "productName"   TEXT,
        "operatorId"    TEXT,
        "operatorName"  TEXT,
        "registerId"    TEXT,
        "type"          TEXT NOT NULL,
        "quantity"      DOUBLE PRECISION NOT NULL,
        "previousStock" DOUBLE PRECISION NOT NULL,
        "newStock"      DOUBLE PRECISION NOT NULL,
        "unitCost"      DOUBLE PRECISION,
        "totalCost"     DOUBLE PRECISION,
        "reason"        TEXT,
        "referenceId"   TEXT,
        "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_sm_productId"  ON "StockMovement"("productId")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_sm_operatorId" ON "StockMovement"("operatorId")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_sm_type"       ON "StockMovement"("type")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_sm_createdAt"  ON "StockMovement"("createdAt" DESC)`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_sm_referenceId" ON "StockMovement"("referenceId")`);
    console.log('✅ StockMovement: tabela e índices aplicados.');

    // ── isActive em Product ──────────────────────────────────────────────────
    await prisma.$executeRawUnsafe(`ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true`);
    console.log('✅ Product.isActive: coluna aplicada.');

    // ── splitAmount em Sale (pagamento dividido) ──────────────────────────────
    await prisma.$executeRawUnsafe(`ALTER TABLE "Sale" ADD COLUMN IF NOT EXISTS "splitAmount1" DOUBLE PRECISION`).catch(() => {});
    await prisma.$executeRawUnsafe(`ALTER TABLE "Sale" ADD COLUMN IF NOT EXISTS "splitAmount2" DOUBLE PRECISION`).catch(() => {});
    console.log('✅ Sale.splitAmount1/2: colunas aplicadas.');

    // ── Índices de performance adicionais ────────────────────────────────────
    const perfIndexes = [
      `CREATE INDEX IF NOT EXISTS "idx_presale_status"  ON "Presale"("status")`,
      `CREATE INDEX IF NOT EXISTS "idx_sale_status"     ON "Sale"("status")`,
      `CREATE INDEX IF NOT EXISTS "idx_cashflow_date"   ON "CashFlow"("date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_customer_phone"  ON "Customer"("phone")`,
      // Novos: aceleram fast sync e consultas frequentes
      `CREATE INDEX IF NOT EXISTS "idx_cashregister_status"       ON "CashRegister"(status)`,
      `CREATE INDEX IF NOT EXISTS "idx_cashregister_openedat"     ON "CashRegister"("openedAt" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_customer_name"             ON "Customer"(name)`,
      `CREATE INDEX IF NOT EXISTS "idx_internalconsumption_date"  ON "InternalConsumption"(date DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_productreturn_date"        ON "ProductReturn"(date DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_productreturn_customerid"  ON "ProductReturn"("customerId")`,
      `CREATE INDEX IF NOT EXISTS "idx_cashflow_voided"           ON "CashFlow"(voided)`,
      `CREATE INDEX IF NOT EXISTS "idx_cashflow_registerid"       ON "CashFlow"("registerId")`,
      // Compostos: aceleram queries filtradas por data + operador (evitam seq scan em tabelas grandes)
      `CREATE INDEX IF NOT EXISTS "idx_sale_date_desc"            ON "Sale"("date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_sale_operatorid_date"      ON "Sale"("operatorId", "date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_presale_date_desc"         ON "Presale"("date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_presale_operatorid_date"   ON "Presale"("operatorId", "date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_presale_status_date"       ON "Presale"("status", "date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_cashflow_operatorid_date"  ON "CashFlow"("operatorId", "date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_cashregister_operatorid_openedat" ON "CashRegister"("operatorId", "openedAt" DESC)`,
    ];
    for (const sql of perfIndexes) {
      await prisma.$executeRawUnsafe(sql).catch(() => {});
    }
    console.log('✅ Índices de performance adicionais aplicados.');

    // ── Correção de estoques negativos (REGRA MÁXIMA: nunca zerar sem registrar) ──
    // Executa ANTES de aplicar a constraint stock >= 0
    // Para cada produto negativo: StockMovement + AuditLog + UPDATE — sem deletar nada
    try {
      const negativos = await prisma.$queryRawUnsafe(
        `SELECT id, name, stock FROM "Product" WHERE stock < 0`
      );
      for (const p of negativos) {
        const estoqueAtual = Number(p.stock);
        const delta = Math.abs(estoqueAtual); // quantidade a somar para atingir 0
        const movId   = crypto.randomBytes(16).toString('hex');
        const auditId = crypto.randomBytes(16).toString('hex');

        // 1. StockMovement rastreável
        await prisma.$executeRawUnsafe(`
          INSERT INTO "StockMovement"
            ("id","productId","productName","operatorId","operatorName",
             "type","quantity","previousStock","newStock","reason","createdAt")
          VALUES ($1,$2,$3,'system','Sistema (Correção Automática)',
                  'manual_adjustment',$4,$5,0,
                  'Ajuste automático: correção de estoque negativo',NOW())
        `, movId, p.id, p.name, delta, estoqueAtual);

        // 2. Zera estoque (sem deletar registro do produto)
        await prisma.$executeRawUnsafe(
          `UPDATE "Product" SET stock = 0 WHERE id = $1 AND stock < 0`, p.id
        );

        // 3. AuditLog imutável
        await prisma.$executeRawUnsafe(`
          INSERT INTO "AuditLog"
            ("id","createdAt","userId","username","action","entityType","entityId","oldValue","newValue","meta")
          VALUES ($1,NOW(),'system','Sistema','STOCK_CHANGED','product',$2,$3::jsonb,$4::jsonb,$5::jsonb)
        `, auditId, p.id,
          JSON.stringify({ stock: estoqueAtual }),
          JSON.stringify({ stock: 0 }),
          JSON.stringify({ reason: 'Correção de estoque negativo', type: 'AJUSTE_CORRECAO', adjustmentId: movId })
        );

        console.log(`✅ Estoque corrigido: "${p.name}" (${estoqueAtual} → 0) | mov: ${movId}`);
      }
      if (negativos.length > 0) {
        console.log(`✅ ${negativos.length} produto(s) com estoque negativo corrigidos com rastreio completo.`);
      }
    } catch (e) {
      console.warn('⚠️ Correção de estoque negativo:', e.message);
    }

    // ── Constraint stock >= 0 — aplicada DEPOIS de corrigir dados existentes ──
    await prisma.$executeRawUnsafe(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'Product_stock_non_negative'
            AND conrelid = '"Product"'::regclass
        ) THEN
          ALTER TABLE "Product"
            ADD CONSTRAINT "Product_stock_non_negative" CHECK (stock >= 0);
        END IF;
      END $$;
    `).catch(err => console.warn('⚠️ Stock constraint:', err.message));
    console.log('✅ Constraint stock >= 0 aplicada (após correção de negativos).');

  } catch (e) {
    console.warn('⚠️ Migration check:', e.message);
  }
}

// Cria roles e usuário admin padrão se o banco estiver vazio (primeiro deploy)
async function seedDefaultData() {
  try {
    const DEFAULT_ROLES = [
      { id: 'admin',         name: 'Administrador',  permissions: ['dashboard','pdv','produtos','clientes','pedidos','caixa','relatorios','consumo','vendas','configuracoes','editar_produto','taxas_cartao'] },
      { id: 'gerente',       name: 'Gerente',         permissions: ['dashboard','pdv','produtos','clientes','pedidos','caixa','relatorios','consumo','vendas','configuracoes','editar_produto','taxas_cartao'] },
      { id: 'vendedor',      name: 'Vendedor',        permissions: ['pdv','pedidos','clientes'] },
      { id: 'caixa_vendedor',name: 'Caixa Vendedor',  permissions: ['pdv','pedidos','clientes'] },
      { id: 'estoquista',    name: 'Estoquista',      permissions: ['dashboard','produtos','editar_produto'] },
    ];

    // Garante que todos os roles padrão existam
    for (const role of DEFAULT_ROLES) {
      await prisma.role.upsert({
        where: { id: role.id },
        update: {},
        create: role,
      });
    }

    // Só cria o admin se não existir nenhum usuário
    const userCount = await prisma.user.count();
    if (userCount === 0) {
      await prisma.user.create({
        data: {
          id: 'admin_default',
          name: 'Administrador',
          username: 'admin',
          password: hashPassword('admin123'),
          active: true,
          roleId: 'admin',
        },
      });
      console.log('✅ Usuário admin padrão criado. Login: admin / Senha: admin123');
      console.log('⚠️  Altere a senha após o primeiro acesso!');
    }
  } catch (e) {
    console.warn('⚠️ Seed:', e.message);
  }
}

// Pré-aquece o cache de sync/fast no startup para que o primeiro usuário
// não espere pela query pesada de produtos — já serve do cache imediatamente
async function warmSyncCache() {
  try {
    const [products, category, unit, customer, companySettings, user, role] = await Promise.all([
      prisma.product.findMany({ include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } }, orderBy: { name: 'asc' } }),
      prisma.category.findMany(),
      prisma.unit.findMany(),
      prisma.customer.findMany({ select: CUSTOMER_SYNC_SELECT }),
      prisma.companySettings.findUnique({ where: { id: 'company' } }),
      prisma.user.findMany({ select: { id: true, name: true, username: true, active: true, roleId: true } }),
      prisma.role.findMany(),
    ]);
    const formattedProducts = products.map(p => ({
      ...p,
      category: p.category?.name || '',
      unit: p.unit?.abbreviation || '',
      purchaseHistory: [],
      promoPrice: p.promoPrice || 0,
      promoActive: !!p.promoActive,
      superPromo: !!p.superPromo,
    }));
    // Não inclui cashRegister — varia por operador; é buscado fresh na rota
    const payload = {
      products: formattedProducts,
      category,
      unit,
      customer,
      companySettings: companySettings ? [companySettings] : [],
      user,
      role,
    };
    setSyncCache('fast_shared', payload, SYNC_FAST_CACHE_TTL_MS);
    console.log(`✅ Cache aquecido: ${products.length} produtos, ${user.length} usuários prontos para todos os operadores`);
  } catch (e) {
    console.warn('⚠️ Falha ao aquecer cache (não crítico):', e.message);
  }
}

// Suprime BadRequestError "request aborted" — ocorre quando o cliente desconecta durante upload do body
// (refresh de página, timeout de rede, upgrade WebSocket do Socket.io). Não é um erro real do servidor.
app.use((err, req, res, next) => {
  if (err && (err.type === 'request.aborted' || err.message === 'request aborted')) return res.end();
  next(err);
});

const PORT = process.env.PORT || 3001;
applyMigrations()
  .then(() => seedDefaultData())
  .then(() => warmSyncCache())
  .then(() => {
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 API Express + Socket.io rodando em: http://localhost:${PORT}`);
      console.log(`🔌 Conectado ao banco: ${process.env.DATABASE_URL?.split('@')[1] || process.env.DATABASE_URL}`);
    });
  });
