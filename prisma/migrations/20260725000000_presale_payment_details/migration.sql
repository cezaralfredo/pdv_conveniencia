-- Pré-finalização de pedido/venda no PDV (troco/maquininha pendente de confirmação)
-- Presale ganha os mesmos campos de detalhe de pagamento que Sale já tem,
-- para poder reconstruir a Sale completa quando o operador confirmar depois.

ALTER TABLE "Presale" ADD COLUMN IF NOT EXISTS "amountReceived" DOUBLE PRECISION;
ALTER TABLE "Presale" ADD COLUMN IF NOT EXISTS "splitAmount1" DOUBLE PRECISION;
ALTER TABLE "Presale" ADD COLUMN IF NOT EXISTS "splitAmount2" DOUBLE PRECISION;
ALTER TABLE "Presale" ADD COLUMN IF NOT EXISTS "usedCredit" DOUBLE PRECISION;
ALTER TABLE "Presale" ADD COLUMN IF NOT EXISTS "changeAsCredit" BOOLEAN DEFAULT false;
