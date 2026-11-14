import crypto from 'crypto';
import { DEFAULT_PKG } from '../utils/constants.js';
import { formatTitleCase } from '../utils/formatting.js';

export async function applyMigrations(prisma) {
  // ─── CRÍTICO: colunas do Sprint 3B devem existir ANTES de qualquer query Prisma ────
  // O Prisma Client gerado com o novo schema faz SELECT dessas colunas em Sale/Presale/CashFlow.
  // Se a coluna não existir no banco, TODA query nesse modelo falha → sync/all falha → UI vazia.
  // Cada statement aqui tem seu próprio try/catch para ser individualmente resiliente.
  const sprint3bColumns = [
    `ALTER TABLE "Sale"     ADD COLUMN IF NOT EXISTS "operatorId" TEXT`,
    `ALTER TABLE "Presale"  ADD COLUMN IF NOT EXISTS "operatorId" TEXT`,
    `ALTER TABLE "Presale"  ADD COLUMN IF NOT EXISTS "registerId" TEXT`,
    `ALTER TABLE "Presale"  ADD COLUMN IF NOT EXISTS "orderNumber" INTEGER`,
    `ALTER TABLE "CashFlow" ADD COLUMN IF NOT EXISTS "operatorId" TEXT`,
    // Sinal de pedido já recebido antes da venda (nov/2026) — aditiva
    `ALTER TABLE "Sale"     ADD COLUMN IF NOT EXISTS "prepaidAmount" DOUBLE PRECISION DEFAULT 0`,
    `ALTER TABLE "Sale"     ADD COLUMN IF NOT EXISTS "cardMachineFee" DOUBLE PRECISION DEFAULT 0`,
    `ALTER TABLE "Sale"     ADD COLUMN IF NOT EXISTS "cardBrand" TEXT`,
    `ALTER TABLE "Sale"     ADD COLUMN IF NOT EXISTS "cardInstallments" INTEGER`,
    `ALTER TABLE "Presale"  ADD COLUMN IF NOT EXISTS "cardMachineFee" DOUBLE PRECISION DEFAULT 0`,
    `ALTER TABLE "Presale"  ADD COLUMN IF NOT EXISTS "cardBrand" TEXT`,
    `ALTER TABLE "Presale"  ADD COLUMN IF NOT EXISTS "cardInstallments" INTEGER`,
    // Mínimo pra entrega grátis no catálogo (nov/2026) — aditiva, começa em R$ 30
    `ALTER TABLE "CompanySettings" ADD COLUMN IF NOT EXISTS "freeDeliveryMinOrder" DOUBLE PRECISION DEFAULT 30`,
    `ALTER TABLE "CompanySettings" ADD COLUMN IF NOT EXISTS "passCardFeeToCustomer" BOOLEAN DEFAULT false`,
    `ALTER TABLE "CompanySettings" ADD COLUMN IF NOT EXISTS "cardFeesConfig" TEXT`,
  ];
  for (const sql of sprint3bColumns) {
    try {
      await prisma.$executeRawUnsafe(sql);
    } catch (e) {
      console.warn('[Sprint 3B] ADD COLUMN:', e.message);
    }
  }

  // Backfill de orderNumber para pedidos legados que estão sem número sequencial
  try {
    await prisma.$executeRawUnsafe(`
      WITH max_val AS (
        SELECT COALESCE(MAX("orderNumber"), 0) AS m FROM "Presale"
      ),
      numbered AS (
        SELECT id, ROW_NUMBER() OVER (ORDER BY "createdAt" ASC, "date" ASC) as rn
        FROM "Presale"
        WHERE "orderNumber" IS NULL
      )
      UPDATE "Presale" p
      SET "orderNumber" = max_val.m + numbered.rn
      FROM numbered, max_val
      WHERE p.id = numbered.id;
    `);
  } catch (e) {
    console.warn('[orderNumber backfill]:', e.message);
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
      ADD COLUMN IF NOT EXISTS "packagesConfig" TEXT,
      ADD COLUMN IF NOT EXISTS "beerType" TEXT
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
    // Horário limite da entrega no catálogo ("22:00"); depois disso é combinada com o atendente
    await prisma.$executeRawUnsafe(`ALTER TABLE "CompanySettings" ADD COLUMN IF NOT EXISTS "deliveryUntil" TEXT`);
    // Pedido com forma de pagamento e taxa de cartão embutida
    // Aditiva com defaults — rollback: basta ignorar as colunas (nunca dropar)
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "Presale"
      ADD COLUMN IF NOT EXISTS "cardFee"       DOUBLE PRECISION DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT
    `).catch(() => {});
    // Taxas iFood (plano básico, plano com entregador iFood e pagamento online)
    // Aditiva com defaults — rollback: basta ignorar as colunas (nunca dropar)
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "CompanySettings"
      ADD COLUMN IF NOT EXISTS "ifoodFeePct"         DOUBLE PRECISION DEFAULT 12,
      ADD COLUMN IF NOT EXISTS "ifoodDeliveryFeePct" DOUBLE PRECISION DEFAULT 23,
      ADD COLUMN IF NOT EXISTS "ifoodPaymentFeePct"  DOUBLE PRECISION DEFAULT 3.2
    `).catch(() => {});

    // Taxas de Cartão Ton (Plano R$ 6 mil a R$ 10 mil — Recebimento na Hora)
    const DEFAULT_TON_CONFIG = JSON.stringify({
      provider: 'Ton',
      planName: 'De R$ 6 mil a R$ 10 mil (Recebe na hora)',
      passCardFeeToCustomer: false,
      defaultBrand: 'visa_master',
      brands: {
        visa_master: {
          label: 'Mastercard e Visa',
          debito: 1.34,
          creditoVista: 3.31,
          parcelado: {
            '2': 7.18, '3': 8.56, '4': 9.44, '5': 10.31, '6': 11.17,
            '7': 12.00, '8': 12.50, '9': 12.55, '10': 12.58, '11': 12.61,
            '12': 12.66, '13': 13.80, '14': 14.75, '15': 15.65, '16': 17.15,
            '17': 17.98, '18': 18.98, '19': 19.48, '20': 19.98, '21': 20.48
          }
        },
        elo_amex: {
          label: 'Elo e Amex',
          debito: 2.63,
          creditoVista: 4.60,
          parcelado: {
            '2': 8.62, '3': 10.00, '4': 10.88, '5': 11.75, '6': 12.61,
            '7': 13.44, '8': 13.94, '9': 13.99, '10': 14.17, '11': 14.86,
            '12': 14.95, '13': 16.09, '14': 17.04, '15': 17.94, '16': 19.44,
            '17': 20.27, '18': 21.27, '19': 21.77, '20': 22.27, '21': 22.77
          }
        }
      }
    });
    await prisma.$executeRawUnsafe(
      `UPDATE "CompanySettings"
       SET "cardFeesConfig" = $1,
           -- Loja que já tinha alguma taxa configurada cobrava a taxa do cliente
           -- (era o único comportamento antes do Ton): mantém o repasse ligado.
           -- No Postgres o SET enxerga os valores ANTIGOS da linha.
           "passCardFeeToCustomer" = (
             COALESCE("debitoFeeValue", 0) > 0 OR
             COALESCE("creditoFeeValue", 0) > 0 OR
             COALESCE("parceladoFeeValue", 0) > 0
           ),
           "debitoFeeType" = 'percent',
           "debitoFeeValue" = CASE WHEN COALESCE("debitoFeeValue", 0) = 0 THEN 1.34 ELSE "debitoFeeValue" END,
           "creditoFeeType" = 'percent',
           "creditoFeeValue" = CASE WHEN COALESCE("creditoFeeValue", 0) = 0 THEN 3.31 ELSE "creditoFeeValue" END,
           "parceladoFeeType" = 'percent',
           "parceladoFeeValue" = CASE WHEN COALESCE("parceladoFeeValue", 0) = 0 THEN 7.18 ELSE "parceladoFeeValue" END
       WHERE "cardFeesConfig" IS NULL`,
      DEFAULT_TON_CONFIG
    ).catch(() => {});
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

    // ── hideFromCatalog em Product (some só do catálogo; PDV normal) ─────────
    await prisma.$executeRawUnsafe(`ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "hideFromCatalog" BOOLEAN NOT NULL DEFAULT false`);
    console.log('✅ Product.hideFromCatalog: coluna aplicada.');

    // ── Validade da oferta (promoStart/promoEnd, "AAAA-MM-DD") ──────────────
    await prisma.$executeRawUnsafe(`ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "promoStart" TEXT`);
    await prisma.$executeRawUnsafe(`ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "promoEnd" TEXT`);
    console.log('✅ Product.promoStart/promoEnd: colunas aplicadas.');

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

    // ── Contas a Pagar / Contas a Receber ──────────────────────────────────────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "Payable" (
        "id"          TEXT NOT NULL PRIMARY KEY,
        "description" TEXT NOT NULL,
        "supplier"    TEXT,
        "category"    TEXT,
        "amount"      DOUBLE PRECISION NOT NULL,
        "dueDate"     TIMESTAMP(3) NOT NULL,
        "status"      TEXT NOT NULL DEFAULT 'pending',
        "paidAt"      TIMESTAMP(3),
        "paidAmount"  DOUBLE PRECISION,
        "cashFlowId"  TEXT,
        "notes"       TEXT,
        "createdBy"   TEXT,
        "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_payable_status"  ON "Payable"("status")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_payable_dueDate" ON "Payable"("dueDate")`);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "Receivable" (
        "id"             TEXT NOT NULL PRIMARY KEY,
        "description"    TEXT NOT NULL,
        "customerId"     TEXT,
        "customerName"   TEXT,
        "category"       TEXT,
        "amount"         DOUBLE PRECISION NOT NULL,
        "dueDate"        TIMESTAMP(3) NOT NULL,
        "status"         TEXT NOT NULL DEFAULT 'pending',
        "receivedAt"     TIMESTAMP(3),
        "receivedAmount" DOUBLE PRECISION,
        "cashFlowId"     TEXT,
        "notes"          TEXT,
        "createdBy"      TEXT,
        "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_receivable_status"     ON "Receivable"("status")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_receivable_dueDate"    ON "Receivable"("dueDate")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "idx_receivable_customerId" ON "Receivable"("customerId")`);
    console.log('✅ Contas a Pagar / Contas a Receber: tabelas e índices aplicados.');

    // ── Auditoria de estoque (F3): chave de idempotência em StockMovement ────
    // Coluna nova e nullable — todo registro histórico fica com
    // idempotencyKey = NULL, que o índice único PARCIAL abaixo ignora de
    // propósito (a unicidade só vale quando o chamador de fato informa uma
    // chave). Aditivo e compatível com os dados existentes; rollback: basta
    // ignorar a coluna/índice, nunca dropar.
    // (O índice NÃO-único comum já vem do `@@index([idempotencyKey])` em
    // schema.prisma, aplicado via `prisma db push` — só o índice ÚNICO
    // PARCIAL abaixo precisa de SQL cru, porque o Prisma não tem sintaxe de
    // schema para índice único com WHERE.)
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "StockMovement" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT
    `).catch(() => {});

    // Confere duplicidade histórica ANTES de criar o índice único — mesma
    // cautela usada na constraint stock >= 0 acima. Como a coluna é nova,
    // o esperado é zero duplicidades, mas confirma antes de garantir no
    // banco (nunca aplica uma constraint às cegas).
    try {
      const dupIdempotencyKeys = await prisma.$queryRawUnsafe(`
        SELECT "idempotencyKey", COUNT(*) AS count
        FROM "StockMovement"
        WHERE "idempotencyKey" IS NOT NULL
        GROUP BY "idempotencyKey"
        HAVING COUNT(*) > 1
      `);
      if (dupIdempotencyKeys.length > 0) {
        console.warn(
          `⚠️ ${dupIdempotencyKeys.length} idempotencyKey(s) duplicada(s) em StockMovement — índice único NÃO aplicado. Investigar antes de tentar novamente:`,
          dupIdempotencyKeys
        );
      } else {
        await prisma.$executeRawUnsafe(`
          CREATE UNIQUE INDEX IF NOT EXISTS "StockMovement_idempotencyKey_key"
          ON "StockMovement"("idempotencyKey")
          WHERE "idempotencyKey" IS NOT NULL
        `);
        console.log('✅ StockMovement.idempotencyKey: coluna e índice único parcial aplicados.');
      }
    } catch (e) {
      console.warn('⚠️ StockMovement.idempotencyKey migration:', e.message);
    }

    // ── F14 (auditoria de estoque): receita de kits (KitItem) ────────────────
    // Kits sempre tiveram isKit/kitPrice no Product, mas a composição
    // (kitItems no frontend) nunca foi persistida — vivia só no estado do
    // navegador que editou o produto por último, então o servidor nunca teve
    // como dar baixa correta nos componentes reais de um kit vendido. Tabela
    // nova, aditiva; nenhum dado existente é alterado.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "KitItem" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "kitProductId" TEXT NOT NULL,
        "componentProductId" TEXT NOT NULL,
        "quantity" DOUBLE PRECISION NOT NULL,
        CONSTRAINT "KitItem_kitProductId_fkey" FOREIGN KEY ("kitProductId") REFERENCES "Product"("id") ON DELETE CASCADE,
        CONSTRAINT "KitItem_componentProductId_fkey" FOREIGN KEY ("componentProductId") REFERENCES "Product"("id") ON DELETE CASCADE
      )
    `).catch(err => console.warn('⚠️ KitItem table:', err.message));
    console.log('✅ KitItem: tabela de composição de kits aplicada.');

    // ── Funcionários e Vales ────────────────────────────────────────────────
    // Tabelas novas, aditivas. Nomes de FK/índice iguais aos que o Prisma
    // gera, pra `prisma db push` não criar duplicatas.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "Employee" (
        "id"         TEXT NOT NULL PRIMARY KEY,
        "name"       TEXT NOT NULL,
        "phone"      TEXT,
        "jobTitle"   TEXT,
        "baseSalary" DOUBLE PRECISION,
        "userId"     TEXT,
        "active"     BOOLEAN NOT NULL DEFAULT true,
        "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(err => console.warn('⚠️ Employee table:', err.message));
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "EmployeeAdvance" (
        "id"            TEXT NOT NULL PRIMARY KEY,
        "employeeId"    TEXT NOT NULL,
        "amount"        DOUBLE PRECISION NOT NULL,
        "date"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "paymentMethod" TEXT NOT NULL,
        "notes"         TEXT,
        "registerId"    TEXT,
        "cashFlowId"    TEXT,
        "status"        TEXT NOT NULL DEFAULT 'open',
        "settlementId"  TEXT,
        "createdBy"     TEXT,
        "authorizedBy"  TEXT,
        "voidedAt"      TIMESTAMP(3),
        "voidedBy"      TEXT,
        "voidedReason"  TEXT,
        "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "EmployeeAdvance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )
    `).catch(err => console.warn('⚠️ EmployeeAdvance table:', err.message));
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmployeeAdvance_employeeId_idx" ON "EmployeeAdvance"("employeeId")`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmployeeAdvance_status_idx" ON "EmployeeAdvance"("status")`).catch(() => {});
    // Finalizar vale um a um: "descontado do salário" ou "funcionário pagou"
    for (const col of [
      `"finalizeMode" TEXT`, `"finalizedAt" TIMESTAMP(3)`, `"finalizedBy" TEXT`,
      `"repaidMethod" TEXT`, `"repaidCashFlowId" TEXT`,
    ]) {
      await prisma.$executeRawUnsafe(`ALTER TABLE "EmployeeAdvance" ADD COLUMN IF NOT EXISTS ${col}`)
        .catch(err => console.warn('⚠️ EmployeeAdvance finalize cols:', err.message));
    }
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "EmployeeSettlement" (
        "id"            TEXT NOT NULL PRIMARY KEY,
        "employeeId"    TEXT NOT NULL,
        "advanceCount"  INTEGER NOT NULL,
        "totalAdvances" DOUBLE PRECISION NOT NULL,
        "grossSalary"   DOUBLE PRECISION,
        "netAmount"     DOUBLE PRECISION,
        "payableId"     TEXT,
        "notes"         TEXT,
        "createdBy"     TEXT,
        "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "EmployeeSettlement_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )
    `).catch(err => console.warn('⚠️ EmployeeSettlement table:', err.message));
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmployeeSettlement_employeeId_idx" ON "EmployeeSettlement"("employeeId")`).catch(() => {});
    console.log('✅ Funcionários/Vales: tabelas aplicadas.');

    // ── Autorização de gerente persistida (antes: Map em memória, 5 min) ────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "OverrideToken" (
        "tokenHash"         TEXT NOT NULL PRIMARY KEY,
        "type"              TEXT NOT NULL,
        "requesterId"       TEXT,
        "requesterUsername" TEXT,
        "authorizerId"      TEXT,
        "authorizerName"    TEXT,
        "method"            TEXT,
        "reason"            TEXT,
        "expiresAt"         TIMESTAMP(3) NOT NULL,
        "usedAt"            TIMESTAMP(3),
        "usedBySaleId"      TEXT,
        "createdAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(err => console.warn('⚠️ OverrideToken table:', err.message));
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "OverrideToken_expiresAt_idx" ON "OverrideToken"("expiresAt")`).catch(() => {});
    console.log('✅ OverrideToken: tabela aplicada.');

    // ── Fotos enviadas guardadas no banco (o disco some a cada deploy) ──────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "UploadedFile" (
        "filename"  TEXT NOT NULL PRIMARY KEY,
        "mimeType"  TEXT NOT NULL,
        "size"      INTEGER NOT NULL,
        "data"      BYTEA NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(err => console.warn('⚠️ UploadedFile table:', err.message));
    console.log('✅ UploadedFile: tabela aplicada.');

    // ── Categoria: ordem dos blocos no catálogo ────────────────────────────
    await prisma.$executeRawUnsafe(`ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER`)
      .catch(err => console.warn('⚠️ Category.sortOrder:', err.message));

    // ── Pedido: estoque já reservado? (null = regra antiga pela origem) ─────
    await prisma.$executeRawUnsafe(`ALTER TABLE "Presale" ADD COLUMN IF NOT EXISTS "stockReserved" BOOLEAN`)
      .catch(err => console.warn('⚠️ Presale.stockReserved:', err.message));

    // ── Pix recebidos lidos das notificações do app do banco (celular) ──────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "PixDevice" (
        "id"         TEXT NOT NULL PRIMARY KEY,
        "name"       TEXT NOT NULL,
        "tokenHash"  TEXT NOT NULL,
        "createdBy"  TEXT,
        "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "lastSeenAt" TIMESTAMP(3),
        "revokedAt"  TIMESTAMP(3)
      )
    `).catch(err => console.warn('⚠️ PixDevice table:', err.message));
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PixDevice_tokenHash_key" ON "PixDevice"("tokenHash")`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "PixNotification" (
        "id"          TEXT NOT NULL PRIMARY KEY,
        "deviceId"    TEXT NOT NULL,
        "dedupKey"    TEXT NOT NULL,
        "packageName" TEXT NOT NULL,
        "title"       TEXT,
        "text"        TEXT,
        "postedAt"    TIMESTAMP(3) NOT NULL,
        "kind"        TEXT NOT NULL DEFAULT 'other',
        "amount"      DOUBLE PRECISION,
        "payerName"   TEXT,
        "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(err => console.warn('⚠️ PixNotification table:', err.message));
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PixNotification_dedupKey_key" ON "PixNotification"("dedupKey")`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PixNotification_postedAt_idx" ON "PixNotification"("postedAt")`).catch(() => {});
    console.log('✅ PixDevice / PixNotification: tabelas aplicadas.');

    // ── Normalização da tipografia dos produtos para Title Case inteligente ─────
    try {
      const allProducts = await prisma.product.findMany({
        select: { id: true, name: true }
      });
      let updatedCount = 0;
      for (const prod of allProducts) {
        if (!prod.name) continue;
        const normalized = formatTitleCase(prod.name);
        if (normalized !== prod.name) {
          await prisma.product.update({
            where: { id: prod.id },
            data: { name: normalized }
          });
          updatedCount++;
        }
      }
      if (updatedCount > 0) {
        console.log(`✅ Tipografia de produtos: ${updatedCount} produto(s) padronizado(s) para Title Case inteligente.`);
      }
    } catch (e) {
      console.warn('⚠️ Normalização de tipografia dos produtos:', e.message);
    }

  } catch (e) {
    console.warn('⚠️ Migration check:', e.message);
  }
}
