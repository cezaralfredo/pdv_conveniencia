import { requireAuth, getAccessScope } from '../middleware/auth.js';
import { auditLog } from '../services/audit.js';
import { verifyOfflineApproval, logOfflineApproval, offlinePayload } from '../services/offlineApproval.js';
import { computeRegisterTotals } from '../../shared/registerTotals.js';
import { formatStoreDateTime } from '../../shared/dates.js';

export function registerCashRegisterRoutes(app, { prisma, io }) {

  // ---- FECHAMENTO ATÔMICO DE CAIXA ----
  app.post('/api/cashRegister/:id/close', requireAuth, async (req, res) => {
    const registerId = req.params.id;
    try {
      const scope = await getAccessScope(req);

      // 1. Verificar existência e posse
      const register = await prisma.cashRegister.findUnique({ where: { id: registerId } });
      if (!register) return res.status(404).json({ error: 'Caixa não encontrado.' });
      if (register.status === 'closed') {
        return res.status(409).json({ error: 'Caixa já está fechado.', code: 'ALREADY_CLOSED' });
      }

      if (!scope.canViewAll && register.operatorId && register.operatorId !== scope.userId) {
        return res.status(403).json({ error: 'Você não tem permissão para fechar este caixa.' });
      }

      // Fechamento feito no app desktop SEM INTERNET (fila offline): confere a
      // senha do gerente que foi verificada no computador — ver offlineApproval.js.
      const { offline: isOfflineClose, offlineApproval, offlineClosedAt } = req.body || {};
      if (isOfflineClose === true) {
        const offlineAuth = await verifyOfflineApproval(prisma, offlineApproval, offlinePayload.registerClose({ registerId }));
        await logOfflineApproval(prisma, {
          session: req.sessionData, approval: offlineApproval, result: offlineAuth,
          action: 'Fechar Caixa',
          details: `Fechamento do caixa aberto em ${formatStoreDateTime(register.openedAt)}${register.operatorName ? ` · ${register.operatorName}` : ''}`,
          location: 'Caixa',
        });
        if (!offlineAuth) {
          return res.status(403).json({ error: 'Senha do gerente usada sem internet não confere (pode ter sido trocada). Feche o caixa de novo.' });
        }
      }

      // 2. Recalcular totais do banco (fonte de verdade)
      const [dbSales, dbFlows] = await Promise.all([
        prisma.sale.findMany({
          where: { registerId, status: { not: 'cancelled' } },
          include: { items: true },
        }),
        prisma.cashFlow.findMany({ where: { registerId, voided: false } }),
      ]);

      // Fallback para vendas antigas (buyPriceAtSale nulo): busca buyPrice em batch
      const nullCostItems = dbSales.flatMap(s => s.items).filter(i => i.buyPriceAtSale == null && i.productId);
      const fallbackBuyPriceMap = new Map();
      if (nullCostItems.length > 0) {
        const fallbackIds = [...new Set(nullCostItems.map(i => i.productId))];
        const fallbackProds = await prisma.product.findMany({
          where: { id: { in: fallbackIds } },
          select: { id: true, buyPrice: true },
        });
        for (const p of fallbackProds) fallbackBuyPriceMap.set(p.id, p.buyPrice);
      }

      const totals = computeRegisterTotals({
        openingBalance: register.openingBalance,
        sales: dbSales,
        flows: dbFlows,
        costOf: (item) => item.buyPriceAtSale ?? fallbackBuyPriceMap.get(item.productId),
      });
      const byPM = totals.byPaymentMethod;
      const { totalIn, totalOut, totalCardFees, openingBalance, totalVarejo, totalAtacado, totalFardo, profitVarejo, profitAtacado, profitFardo } = totals;
      const expectedDinheiro = totals.expectedCash;

      const { countedCash: countedCashRaw, closedBy: closedByBody } = req.body || {};
      // Offline: vale a hora em que o caixa foi fechado no computador (se fizer sentido)
      const closedAt = (() => {
        if (isOfflineClose === true && typeof offlineClosedAt === 'string') {
          const t = new Date(offlineClosedAt).getTime();
          if (Number.isFinite(t) && t <= Date.now() + 5 * 60_000 && t >= new Date(register.openedAt).getTime()) {
            return new Date(t).toISOString();
          }
        }
        return new Date().toISOString();
      })();
      const countedCashValue = typeof countedCashRaw === 'number' ? Math.round(countedCashRaw * 100) / 100 : expectedDinheiro;
      const cashDifference = Math.round((countedCashValue - expectedDinheiro) * 100) / 100;
      const { netTotal, closingBalance } = totals;

      const closingSnapshot = {
        byPaymentMethod: byPM,
        countedCash: countedCashValue,
        expectedCash: expectedDinheiro,
        cashDifference,
        totalIn,
        totalOut,
        netTotal,
        openingBalance,
        closingBalance,
        totalCardFees,
        totalVarejo,
        totalAtacado,
        totalFardo,
        profitVarejo,
        profitAtacado,
        profitFardo,
        bottleDepositsHeld: totals.bottleDepositsHeld,
        bottleDepositsInDrawer: totals.bottleDepositsInDrawer,
        closedAt,
        closedBy: closedByBody || scope.username || 'desconhecido',
        salesCount: dbSales.length,
        recalculatedFromDB: true,
        ...(isOfflineClose === true ? { closedOffline: true } : {}),
      };

      // 3. Fechamento atômico — verifica novamente dentro da transação
      const closed = await prisma.$transaction(async (tx) => {
        const fresh = await tx.cashRegister.findUnique({ where: { id: registerId }, select: { status: true } });
        if (fresh?.status === 'closed') {
          throw Object.assign(new Error('Caixa já está fechado.'), { code: 'ALREADY_CLOSED' });
        }
        return tx.cashRegister.update({
          where: { id: registerId },
          data: {
            status: 'closed',
            closedAt,
            closingBalance,
            closingSnapshot,
            countedCash: countedCashValue,
            cashDifference,
            totalInCash: expectedDinheiro,
            totalPix: byPM.pix,
            totalCard: byPM.cartaoTotal,
            totalDebito: byPM.debito,
            totalCredito: byPM.credito,
            totalParcelado: byPM.parcelado,
            totalCardFees,
            totalVarejo,
            totalAtacado,
            totalFardo,
            profitVarejo,
            profitAtacado,
            profitFardo,
            totalIn,
            totalOut,
          },
        });
      });

      auditLog({
        userId: scope.userId, username: scope.username,
        action: 'CASH_REGISTER_CLOSED', entityType: 'cashRegister', entityId: registerId,
        meta: { closingBalance, salesCount: dbSales.length, closedAt, recalculatedFromDB: true },
        ip: req.ip,
      });

      io.emit('data:changed', { model: 'cashRegister' });
      res.json({ success: true, register: closed, closingSnapshot });
    } catch (error) {
      if (error.code === 'ALREADY_CLOSED') {
        return res.status(409).json({ error: 'Caixa já está fechado.', code: 'ALREADY_CLOSED' });
      }
      console.error('Erro ao fechar caixa', registerId, error);
      res.status(500).json({ error: error.message });
    }
  });

}
