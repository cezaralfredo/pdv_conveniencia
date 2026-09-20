import crypto from 'crypto';

// STOCK MOVEMENT — helper append-only (nunca deleta, nunca recalcula estoque)
// ──────────────────────────────────────────────────────────────────────────────
// F7 (auditoria de estoque): antes, qualquer falha nesse INSERT era engolida
// (só um console.warn) — a transação chamadora continuava e confirmava a
// mudança de estoque sem nenhum registro de auditoria correspondente,
// quebrando silenciosamente a conferência "estoque atual = soma das
// movimentações". Agora o erro sobe: como toda chamada real a esta função
// já roda dentro de um prisma.$transaction (checkout, cancelamento, troca,
// stock-adjust), deixar subir força o ROLLBACK da mudança de estoque junto —
// nunca fica estoque alterado sem o movimento correspondente. É também o que
// torna a proteção de idempotência (F3) confiável: se o INSERT falhar por
// violar o índice único de idempotencyKey (corrida entre duas requisições
// concorrentes), a transação inteira desfaz a mudança de estoque que ela
// mesma acabou de aplicar, em vez de confirmar um estado inconsistente.
export const createStockMovement = async (client, data) => {
  const id = `sm_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  await client.$executeRawUnsafe(
    `INSERT INTO "StockMovement"
       ("id","productId","productName","operatorId","operatorName","registerId",
        "type","quantity","previousStock","newStock","unitCost","totalCost",
        "reason","referenceId","idempotencyKey","createdAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW())`,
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
    data.idempotencyKey || null,
  );
};
