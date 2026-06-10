import crypto from 'crypto';

// STOCK MOVEMENT — helper append-only (nunca deleta, nunca recalcula estoque)
// ──────────────────────────────────────────────────────────────────────────────
export const createStockMovement = async (client, data) => {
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
