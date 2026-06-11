import express from 'express';
import cors from 'cors';
import compression from 'compression';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer } from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import crypto from 'crypto';

// ─── Grupo 1 — banco e debug ─────────────────────────────────────────────────
import prisma from './server/db/client.js';
import { reportCashierPerfDebug } from './server/utils/debug.js';

// ─── Grupo 2 — cache de sync ──────────────────────────────────────────────────
import { getSyncCache, setSyncCache } from './server/middleware/cache.js';

// ─── Grupo 3A — sessões e cookies ─────────────────────────────────────────────
import { getRequestSessionId } from './server/middleware/session.js';

// ─── Grupo 3C — auth, permissões e auditoria ─────────────────────────────────
import { auditLog } from './server/services/audit.js';
import { requireAuth, getAccessScope, invalidateRoleCache } from './server/middleware/auth.js';

// ─── Grupo 4A — serviço de estoque ───────────────────────────────────────────
import { createStockMovement } from './server/services/stock.js';

// ─── Grupo 5 — emissores Socket.io ───────────────────────────────────────────
import { setupSocketEmitters } from './server/socket.js';

// ─── Grupo 6 — rotas públicas ─────────────────────────────────────────────────
import { registerPublicRoutes } from './server/routes/public.routes.js';

// ─── Grupo 7 — rotas de mídia ─────────────────────────────────────────────────
import { registerMediaRoutes } from './server/routes/media.routes.js';

// ─── Grupo 8 — rotas de configurações ────────────────────────────────────────
import { registerSettingsRoutes } from './server/routes/settings.routes.js';

// ─── Grupo 9 — rotas de autenticação ─────────────────────────────────────────
import { registerAuthRoutes } from './server/routes/auth.routes.js';

// ─── Grupo 10 — rotas de produtos ────────────────────────────────────────────
import { registerProductRoutes } from './server/routes/products.routes.js';

// ─── Grupo 11 — rotas de stock-movements ─────────────────────────────────────
import { registerStockRoutes } from './server/routes/stock.routes.js';

// ─── Grupo 12 — rotas de devoluções ──────────────────────────────────────────
import { registerReturnsRoutes } from './server/routes/returns.routes.js';

// ─── Grupo 13 — rotas de sincronização ───────────────────────────────────────
import { registerSyncRoutes } from './server/routes/sync.routes.js';

// ─── Grupo 14A — DELETE /api/sale/:id ────────────────────────────────────────
import { registerSalesRoutes } from './server/routes/sales.routes.js';

// ─── Grupo 14B — cashFlow routes ─────────────────────────────────────────────
import { registerCashFlowRoutes } from './server/routes/cashFlow.routes.js';

// ─── Grupo 15 — cashRegister close ───────────────────────────────────────────
import { registerCashRegisterRoutes } from './server/routes/cashRegister.routes.js';

// ─── Grupo 16 — checkout ─────────────────────────────────────────────────────
import { registerCheckoutRoutes } from './server/routes/checkout.routes.js';

// ─── Grupo 17 — admin (backup + transaction-data) ────────────────────────────
import { registerAdminRoutes } from './server/routes/admin.routes.js';

// ─── Grupo 18 — CRUD genérico (models.forEach) ───────────────────────────────
import { registerCrudRoutes } from './server/routes/crud.routes.js';

// ─── Grupo 0 — utilitários puros extraídos para server/utils/ ────────────────
import {
  SYNC_FAST_CACHE_TTL_MS,
  SIMPLE_PUSH_MODELS, ISOLATED_MODELS, FINANCIAL_MODELS,
  CUSTOMER_SYNC_SELECT, models, HASHED_ASSET_RE,
  DEFAULT_ROLES, DEFAULT_PKG,
} from './server/utils/constants.js';
import { safeParseFloat, safeParseInt } from './server/utils/parsing.js';
import { hashPassword } from './server/utils/crypto.js';
import { formatRecordWithItems, zodError, paymentToCashType, isOpenRegisterConflict } from './server/utils/formatting.js';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Diretório de uploads persistente
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*', methods: ['GET', 'POST'] } });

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


// ──────────────────────────────────────────────────────────────────────────────

registerProductRoutes(app, { prisma, emitPush, emitPushNoInvalidate, io });

registerSettingsRoutes(app, { prisma, emitPush, io });

registerSyncRoutes(app, { prisma, getSyncCache, setSyncCache });
registerPublicRoutes(app, { prisma, io, getSyncCache, setSyncCache });

registerAuthRoutes(app, { prisma, auditLog });

registerStockRoutes(app, { prisma });

registerReturnsRoutes(app, { prisma, io });


registerCheckoutRoutes(app, { prisma, io, getSyncCache });

// ============================================================
// LIVRO-CAIXA IMUTÁVEL
// DELETE de cashFlow é bloqueado — use o endpoint de estorno
registerCashFlowRoutes(app, { prisma, io });

registerSalesRoutes(app, { prisma, io });


registerCrudRoutes(app, { prisma, io, emitPush });

registerCashRegisterRoutes(app, { prisma, io });

registerAdminRoutes(app, { prisma, io });

// ---------- UPLOAD DE IMAGENS ----------
app.use('/uploads', express.static(uploadsDir));

registerMediaRoutes(app, { uploadsDir });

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
