-- Migration: ERP Audit, Session Persistence, Immutable Ledger
-- Aplicar com: npx prisma db push  ou  psql $DATABASE_URL < migration.sql

-- 1. Tabela de auditoria (imutável — apenas INSERT)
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
);
CREATE INDEX IF NOT EXISTS "AuditLog_userId_idx" ON "AuditLog"("userId");
CREATE INDEX IF NOT EXISTS "AuditLog_action_idx" ON "AuditLog"("action");
CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- 2. Sessões persistentes (substitui Map em memória)
CREATE TABLE IF NOT EXISTS "Session" (
  "id"        TEXT NOT NULL PRIMARY KEY,
  "userId"    TEXT NOT NULL,
  "username"  TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "lastSeen"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ip"        TEXT,
  "userAgent" TEXT
);
CREATE INDEX IF NOT EXISTS "Session_userId_idx" ON "Session"("userId");
CREATE INDEX IF NOT EXISTS "Session_expiresAt_idx" ON "Session"("expiresAt");

-- 3. Campos de imutabilidade em CashFlow
ALTER TABLE "CashFlow"
  ADD COLUMN IF NOT EXISTS "cashType"     TEXT DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS "voided"       BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "voidedAt"     TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "voidedBy"     TEXT,
  ADD COLUMN IF NOT EXISTS "voidedReason" TEXT,
  ADD COLUMN IF NOT EXISTS "reversalOf"   TEXT;

-- 4. Campos de snapshot e diferença no CashRegister
ALTER TABLE "CashRegister"
  ADD COLUMN IF NOT EXISTS "closingSnapshot" JSONB,
  ADD COLUMN IF NOT EXISTS "countedCash"     FLOAT,
  ADD COLUMN IF NOT EXISTS "cashDifference"  FLOAT;

-- 5. Tabela de void de CashFlow (registro extra para auditoria de estornos)
CREATE TABLE IF NOT EXISTS "CashFlowVoid" (
  "id"              TEXT NOT NULL PRIMARY KEY,
  "originalEntryId" TEXT NOT NULL UNIQUE,
  "voidedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedBy"        TEXT,
  "voidedByName"    TEXT,
  "reason"          TEXT NOT NULL,
  "reversalEntryId" TEXT
);
