import crypto from 'crypto';
import { z } from 'zod';
import { requireAuth, getAccessScope } from '../middleware/auth.js';
import { createStockMovement } from '../services/stock.js';
import { zodError } from '../utils/formatting.js';
import { withSerializableRetry } from '../utils/dbRetry.js';

const StockAdjustSchema = z.object({
  changes: z.array(z.object({
    productId: z.string().min(1),
    delta: z.number().refine(v => v !== 0, 'delta não pode ser zero'),
    type: z.string().min(1),
    reason: z.string().optional().nullable(),
    referenceId: z.string().optional().nullable(),
    // F3 — chave de idempotência do COMANDO (não do documento de origem).
    // Opcional por compatibilidade com chamadores ainda não atualizados,
    // mas fortemente recomendada: sem ela, esta operação específica não
    // tem proteção contra duplo clique/retry (ver comentário na rota).
    idempotencyKey: z.string().min(1).max(200).optional().nullable(),
  })).min(1),
  registerId: z.string().optional().nullable(),
});

export function registerStockRoutes(app, { prisma, io, getSyncCache }) {

  // ============================================================
  // ENDPOINT ATÔMICO: AJUSTE DE ESTOQUE (deltas, nunca valor absoluto)
  // Substitui o padrão antigo de "ler estoque do navegador, somar/subtrair
  // e gravar valor absoluto" — que perdia baixas/entradas concorrentes de
  // outros terminais. Cada produto é ajustado com uma única UPDATE relativa
  // (stock = stock + delta) via SQL, nunca lendo-e-reescrevendo um número
  // fixo. Clampa em 0 (nunca fica negativo) em vez de rejeitar a operação —
  // mesma semântica que o código antigo já tinha ao usar Math.max(0, ...).
  // Usado por: cancelamento de pedido, devolução/troca, edição de venda,
  // consumo interno, recebimento, ajustes em massa, fechamento de caixa etc.
  //
  // F3 (auditoria de estoque) — IDEMPOTÊNCIA:
  // Cada `change` pode trazer um `idempotencyKey` — uma chave que identifica
  // de forma inequívoca UM COMANDO de ajuste (ex.: um clique específico em
  // "Salvar Alterações"), gerada pelo chamador. Não usamos `referenceId +
  // type + productId` como chave, porque essa combinação pode legitimamente
  // se repetir (ex.: duas edições distintas da mesma venda, em momentos
  // diferentes, geram dois movimentos válidos com o mesmo referenceId).
  //
  // A checagem ("essa chave já foi aplicada?") e a aplicação (UPDATE do
  // estoque + INSERT do movimento) acontecem dentro da MESMA transação
  // Serializable — nunca "checa fora, aplica depois". Sob duas requisições
  // genuinamente simultâneas com a mesma chave, o Postgres garante que uma
  // das duas transações aborte com erro de serialização (nunca deixa as
  // duas lerem "não existe" e gravarem as duas); a perdedora é reexecutada
  // automaticamente (withSerializableRetry) e, ao reconsultar, encontra a
  // chave já aplicada pela vencedora — resultado final idempotente em vez
  // de estoque duplicado ou erro exposto ao operador. O índice único
  // parcial em StockMovement.idempotencyKey (ver migrations.js) é a segunda
  // camada de defesa, independente do nível de isolamento da transação.
  // ============================================================
  // Só id + estoque de todos os produtos (poucos KB). O aviso 'productStock'
  // (venda, ajuste, recebimento em outro terminal/aba) usava o sync leve, que
  // NÃO traz produtos — o PDV aberto ficava até 5 min com o estoque antigo.
  app.get('/api/products/stock-levels', requireAuth, async (req, res) => {
    try {
      const rows = await prisma.product.findMany({ select: { id: true, stock: true } });
      res.json(rows);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post('/api/products/stock-adjust', requireAuth, async (req, res) => {
    const parsed = StockAdjustSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Payload inválido: ' + zodError(parsed.error) });
    }
    const { changes, registerId } = parsed.data;
    const session = req.sessionData;

    try {
      const applied = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const results = [];
        for (const { productId, delta, type, reason, referenceId, idempotencyKey } of changes) {
          // Comando já processado antes (retry de rede, duplo clique que
          // escapou do guard visual, ou a segunda tentativa depois de uma
          // transação concorrente vencedora) — não reaplica o delta.
          if (idempotencyKey) {
            const already = await tx.stockMovement.findFirst({
              where: { idempotencyKey },
              select: { productId: true, previousStock: true, newStock: true },
            });
            if (already) {
              results.push({
                productId: already.productId,
                previousStock: already.previousStock,
                newStock: already.newStock,
                deduped: true,
              });
              continue;
            }
          }

          const product = await tx.product.findUnique({
            where: { id: productId },
            select: { id: true, name: true, stock: true },
          });
          if (!product) continue; // produto excluído — ignora, não derruba o resto do lote

          const previousStock = product.stock;
          const rows = await tx.$queryRawUnsafe(
            `UPDATE "Product" SET stock = GREATEST(0, stock + $1) WHERE id = $2 RETURNING stock`,
            delta, productId
          );
          const newStock = rows[0]?.stock ?? previousStock;
          const actualDelta = Math.round((newStock - previousStock) * 1000) / 1000;

          if (actualDelta !== 0) {
            await createStockMovement(tx, {
              productId,
              productName:  product.name,
              operatorId:   session?.userId   || null,
              operatorName: session?.username || null,
              registerId:   registerId || null,
              type, quantity: actualDelta, previousStock, newStock,
              reason:      reason || null,
              referenceId: referenceId || null,
              idempotencyKey: idempotencyKey || null,
            });
          }
          results.push({ productId, previousStock, newStock, deduped: false });
        }
        return results;
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      // Atualiza estoque no fast_shared cache (mesmo padrão do checkout)
      const sharedCache = getSyncCache?.('fast_shared');
      if (sharedCache) {
        if (!sharedCache._productIdx) {
          sharedCache._productIdx = new Map(sharedCache.products.map(p => [p.id, p]));
        }
        for (const { productId, newStock } of applied) {
          const p = sharedCache._productIdx.get(productId);
          if (p) p.stock = newStock;
        }
      }
      io?.emit('data:changed', { model: 'productStock' });

      res.json({ success: true, changes: applied });
    } catch (error) {
      console.error('[STOCK ADJUST]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

  // Atualiza somente packagesConfig — nunca toca em stock ou outros campos.
  // Usado por "aplicar embalagens a todos os produtos", que antes reenviava
  // o catálogo inteiro (via saveProducts) e sobrescrevia o estoque de todo
  // mundo com o valor desatualizado que estava em cache no navegador.
  app.patch('/api/products/:id/packages-config', requireAuth, async (req, res) => {
    try {
      const { packagesConfig } = req.body;
      if (typeof packagesConfig !== 'string') {
        return res.status(400).json({ error: 'packagesConfig deve ser uma string JSON.' });
      }
      await prisma.product.update({
        where: { id: req.params.id.toString() },
        data: { packagesConfig },
      });
      io?.emit('data:changed', { model: 'products' });
      res.json({ success: true });
    } catch (error) {
      console.error('[PACKAGES CONFIG PATCH]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

  // --- EXTRATO DE ESTOQUE — StockMovement ---
  // Append-only: apenas GET (leitura) e POST/batch (criação de lotes)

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

}
