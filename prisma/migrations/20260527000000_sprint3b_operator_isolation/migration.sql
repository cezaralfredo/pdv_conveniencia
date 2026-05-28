-- Sprint 3B: Isolamento definitivo por operador
-- Adiciona operatorId a Sale, Presale, CashFlow
-- Adiciona registerId a Presale
-- Adiciona índices em todos os novos campos + CashRegister.operatorId

-- Sale: novo campo operatorId
ALTER TABLE "Sale" ADD COLUMN IF NOT EXISTS "operatorId" TEXT;
CREATE INDEX IF NOT EXISTS "Sale_operatorId_idx" ON "Sale"("operatorId");
CREATE INDEX IF NOT EXISTS "Sale_registerId_idx" ON "Sale"("registerId");

-- Presale: novos campos operatorId e registerId
ALTER TABLE "Presale" ADD COLUMN IF NOT EXISTS "operatorId" TEXT;
ALTER TABLE "Presale" ADD COLUMN IF NOT EXISTS "registerId" TEXT;
CREATE INDEX IF NOT EXISTS "Presale_operatorId_idx" ON "Presale"("operatorId");

-- CashFlow: novo campo operatorId
ALTER TABLE "CashFlow" ADD COLUMN IF NOT EXISTS "operatorId" TEXT;
CREATE INDEX IF NOT EXISTS "CashFlow_operatorId_idx" ON "CashFlow"("operatorId");

-- CashRegister: índice em operatorId (campo já existe)
CREATE INDEX IF NOT EXISTS "CashRegister_operatorId_idx" ON "CashRegister"("operatorId");

-- Backfill Sale.operatorId via JOIN com User por username (createdBy)
UPDATE "Sale" s
SET "operatorId" = u.id
FROM "User" u
WHERE s."createdBy" = u.username
  AND s."operatorId" IS NULL;

-- Backfill Presale.operatorId via JOIN com User por username (createdBy)
UPDATE "Presale" p
SET "operatorId" = u.id
FROM "User" u
WHERE p."createdBy" = u.username
  AND p."operatorId" IS NULL;

-- Backfill CashFlow.operatorId via CashRegister (registerId → operatorId)
UPDATE "CashFlow" cf
SET "operatorId" = cr."operatorId"
FROM "CashRegister" cr
WHERE cf."registerId" = cr.id
  AND cf."operatorId" IS NULL
  AND cr."operatorId" IS NOT NULL;
