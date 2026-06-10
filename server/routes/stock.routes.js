import crypto from 'crypto';
import { requireAuth, getAccessScope } from '../middleware/auth.js';

export function registerStockRoutes(app, { prisma }) {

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
