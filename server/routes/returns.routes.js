import { requireAuth } from '../middleware/auth.js';
import { safeParseFloat } from '../utils/parsing.js';

export function registerReturnsRoutes(app, { prisma, io }) {

  // --- PRODUCT RETURNS (DEVOLUÇÕES) ---

  app.get('/api/returns', requireAuth, async (req, res) => {
    try {
      const since90 = new Date();
      since90.setDate(since90.getDate() - 90);
      const returns = await prisma.productReturn.findMany({
        where: { date: { gte: since90 } },
        include: { returnItems: true, exchangeItems: true },
        orderBy: { date: 'desc' },
        take: 500,
      });
      res.json(returns);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post('/api/returns', requireAuth, async (req, res) => {
    try {
      const {
        id, returnItems, exchangeItems,
        returnedTotal: bodyReturnedTotal, exchangeTotal: bodyExchangeTotal, balance: bodyBalance,
        date, ...rest
      } = req.body;

      // returnItems/exchangeItems são relações (ReturnItem[]/ExchangeItem[]), não
      // colunas JSON — precisam do wrapper `{ create: [...] }` do Prisma; um array
      // cru aqui lançava erro de validação e a devolução nunca era persistida com itens.
      const cleanReturnItems = Array.isArray(returnItems) ? returnItems.map(i => ({
        productId: i.productId,
        name: i.name,
        quantity: safeParseFloat(i.quantity),
        price: safeParseFloat(i.price),
        reason: i.reason || null,
      })) : [];
      const cleanExchangeItems = Array.isArray(exchangeItems) ? exchangeItems.map(i => ({
        productId: i.productId,
        name: i.name,
        quantity: safeParseFloat(i.quantity),
        price: safeParseFloat(i.price),
      })) : [];

      // Recalcula os totais a partir dos itens reais — nunca confia no total enviado
      // pelo cliente (o mesmo padrão usado para `sale.total` em crud.routes.js).
      const returnedTotal = Math.round(cleanReturnItems.reduce((s, i) => s + i.price * i.quantity, 0) * 100) / 100;
      const exchangeTotal = Math.round(cleanExchangeItems.reduce((s, i) => s + i.price * i.quantity, 0) * 100) / 100;
      const balance = Math.round((returnedTotal - exchangeTotal) * 100) / 100;

      if (Math.abs(safeParseFloat(bodyReturnedTotal) - returnedTotal) > 0.02 || Math.abs(safeParseFloat(bodyExchangeTotal) - exchangeTotal) > 0.02) {
        console.warn(`[AUDITORIA] Devolução: totais frontend (returnedTotal=${bodyReturnedTotal}, exchangeTotal=${bodyExchangeTotal}) != recalculado (returnedTotal=${returnedTotal}, exchangeTotal=${exchangeTotal}) — corrigindo`);
      }

      const ret = await prisma.productReturn.create({
        data: {
          ...rest,
          id: id ? id.toString() : undefined,
          date: date ? new Date(date) : new Date(),
          returnedTotal,
          exchangeTotal,
          balance,
          returnItems: { create: cleanReturnItems },
          exchangeItems: { create: cleanExchangeItems },
        },
        include: { returnItems: true, exchangeItems: true },
      });
      // Nome do modelo precisa bater com o que o cliente escuta em refreshSingleModel
      // ('productReturn', não 'returns') — senão o evento é descartado em silêncio
      // e outras telas abertas não recebem a devolução em tempo real.
      io.emit('data:changed', { model: 'productReturn' });
      res.json(ret);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete('/api/returns/:id', requireAuth, async (req, res) => {
    try {
      await prisma.productReturn.delete({ where: { id: req.params.id } });
      io.emit('data:changed', { model: 'productReturn' });
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

}
