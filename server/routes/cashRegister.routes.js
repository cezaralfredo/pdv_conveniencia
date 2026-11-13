import { requireAuth, getAccessScope } from '../middleware/auth.js';
import { auditLog } from '../services/audit.js';
import { verifyOfflineApproval, logOfflineApproval, offlinePayload } from '../services/offlineApproval.js';

export function registerCashRegisterRoutes(app, { prisma, io }) {

  // ---- FECHAMENTO ATÔMICO DE CAIXA ----
  app.post('/api/cashRegister/:id/close', requireAuth, async (req, res) => {
    const registerId = req.params.id;
    try {
      const scope = await getAccessScope(req);
      console.log('[CashRegister.close] id:', registerId, 'userId:', scope.userId, 'canViewAll:', scope.canViewAll);

      // 1. Verificar existência e posse
      const register = await prisma.cashRegister.findUnique({ where: { id: registerId } });
      if (!register) return res.status(404).json({ error: 'Caixa não encontrado.' });
      console.log('[CashRegister.close] status:', register.status, 'operatorId:', register.operatorId);
      if (register.status === 'closed') {
        console.log('[CashRegister.close] 409 — caixa já está fechado (pré-check)');
        return res.status(409).json({ error: 'Caixa já está fechado.', code: 'ALREADY_CLOSED' });
      }

      if (!scope.canViewAll && register.operatorId && register.operatorId !== scope.userId) {
        console.log('[CashRegister.close] 403 — operatorId:', register.operatorId, '!== userId:', scope.userId);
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
          details: `Fechamento do caixa aberto em ${new Date(register.openedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}${register.operatorName ? ` · ${register.operatorName}` : ''}`,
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

      const isCard = (pm) => ['Cartão', 'Débito', 'Crédito', 'Crédito Parcelado'].includes(pm || '');
      const byPM = { dinheiro: 0, pix: 0, debito: 0, credito: 0, parcelado: 0, pagarDepois: 0, cartaoTotal: 0 };
      let totalVarejo = 0, totalAtacado = 0, profitVarejo = 0, profitAtacado = 0;

      for (const s of dbSales) {
        const pm = s.paymentMethod || '';
        const total = Number(s.total) || 0;
        // A taxa de cartão (repasse ao cliente) não entra no caixa — vai para a
        // operadora. Cada forma de cartão conta o valor da venda (líquido).
        const fee = Number(s.cardFee) || 0;

        if (pm.includes(' + ')) {
          // Pagamento dividido: distribuir pelos valores reais de cada método,
          // descontando a taxa proporcionalmente das partes no cartão
          const methods = pm.split(' + ');
          const amounts = [Number(s.splitAmount1) || 0, Number(s.splitAmount2) || 0];
          const cardCharged = methods.reduce((acc, m, i) => isCard(m) ? acc + amounts[i] : acc, 0);
          for (let i = 0; i < methods.length; i++) {
            const m = methods[i];
            let amt = amounts[i];
            if (isCard(m) && cardCharged > 0) amt = amt - fee * (amt / cardCharged); // líquido
            if (m === 'Pagar Depois')           byPM.pagarDepois += amt;
            else if (m === 'Pix')               byPM.pix += amt;
            else if (m === 'Débito')            { byPM.debito += amt; byPM.cartaoTotal += amt; }
            else if (m === 'Crédito')           { byPM.credito += amt; byPM.cartaoTotal += amt; }
            else if (m === 'Crédito Parcelado') { byPM.parcelado += amt; byPM.cartaoTotal += amt; }
            else if (m === 'Cartão')            byPM.cartaoTotal += amt;
            else if (!isCard(m))                byPM.dinheiro += amt;
          }
        } else {
          // Sinal de pedido já contado no caixa/forma em que foi pago:
          // aqui entra só o restante (split já chega com os valores do restante)
          const due = total - (Number(s.prepaidAmount) || 0);
          const net = due - fee; // valor da venda sem a taxa do cartão
          if (pm === 'Pagar Depois')           byPM.pagarDepois += due;
          else if (pm === 'Pix')               byPM.pix += due;
          else if (pm === 'Débito')            { byPM.debito += net; byPM.cartaoTotal += net; }
          else if (pm === 'Crédito')           { byPM.credito += net; byPM.cartaoTotal += net; }
          else if (pm === 'Crédito Parcelado') { byPM.parcelado += net; byPM.cartaoTotal += net; }
          else if (pm === 'Cartão')            byPM.cartaoTotal += net;
          else if (!isCard(pm))                byPM.dinheiro += due;
        }

        for (const item of (s.items || [])) {
          const revenue = Number(item.unitPrice) * Number(item.quantity);
          const cost = (Number(item.buyPriceAtSale ?? fallbackBuyPriceMap.get(item.productId)) || 0) * Number(item.quantity);
          if (item.isWholesale || item.isAtacarejo) {
            totalAtacado += revenue;
            profitAtacado += (revenue - cost);
          } else {
            totalVarejo += revenue;
            profitVarejo += (revenue - cost);
          }
        }
      }

      // Pagamentos de pedido via CashFlow (type=in, orderId preenchido, ativos)
      const orderFlows = dbFlows.filter(f => f.type === 'in' && f.orderId && !f.voided && !f.reversalOf);
      for (const f of orderFlows) {
        const pm = f.paymentMethod || '';
        const amt = Number(f.amount);
        if (pm === 'Pix')          byPM.pix += amt;
        else if (pm === 'Débito')  { byPM.debito += amt; byPM.cartaoTotal += amt; }
        else if (pm === 'Crédito') { byPM.credito += amt; byPM.cartaoTotal += amt; }
        else if (pm === 'Crédito Parcelado') { byPM.parcelado += amt; byPM.cartaoTotal += amt; }
        else                       byPM.dinheiro += amt;
      }

      for (const k of Object.keys(byPM)) {
        byPM[k] = Math.round(byPM[k] * 100) / 100;
      }

      // Entradas de vendas excluem a taxa de cartão e o valor a prazo/fiado ("Pagar Depois")
      const salesIn = Math.round(
        (dbSales.reduce((a, s) => a + (Number(s.total) - (Number(s.cardFee) || 0) - (Number(s.prepaidAmount) || 0)), 0) - byPM.pagarDepois) * 100
      ) / 100;
      const manualFlowIn = Math.round(dbFlows
        .filter(f =>
          f.type === 'in' && !f.orderId && !f.voided && !f.reversalOf &&
          !f.description?.startsWith('Venda ') &&
          !f.description?.startsWith('Troca -') &&
          !f.description?.startsWith('Ajuste Venda')
        )
        .reduce((a, f) => a + Number(f.amount), 0) * 100) / 100;
      const manualCashIn = Math.round(dbFlows
        .filter(f =>
          f.type === 'in' && !f.orderId && !f.voided && !f.reversalOf &&
          !f.description?.startsWith('Venda ') &&
          !f.description?.startsWith('Troca -') &&
          !f.description?.startsWith('Ajuste Venda') &&
          (!f.paymentMethod || f.paymentMethod === 'Dinheiro' || f.paymentMethod === 'Outros')
        )
        .reduce((a, f) => a + Number(f.amount), 0) * 100) / 100;
      const orderPaymentsTotal = Math.round(orderFlows.reduce((a, f) => a + Number(f.amount), 0) * 100) / 100;
      const totalIn = Math.round((salesIn + manualFlowIn + orderPaymentsTotal) * 100) / 100;

      const totalOut = Math.round(dbFlows
        .filter(f =>
          f.type === 'out' && !f.voided && !f.reversalOf &&
          !f.description?.startsWith('Estorno Venda') &&
          !f.description?.startsWith('Troca -')
        )
        .reduce((a, f) => a + Number(f.amount), 0) * 100) / 100;
      const totalCashOut = Math.round(dbFlows
        .filter(f =>
          f.type === 'out' && !f.voided && !f.reversalOf &&
          !f.description?.startsWith('Estorno Venda') &&
          !f.description?.startsWith('Troca -') &&
          (!f.paymentMethod || f.paymentMethod === 'Dinheiro' || f.paymentMethod === 'Outros')
        )
        .reduce((a, f) => a + Number(f.amount), 0) * 100) / 100;

      const totalCardFees = Math.round(dbSales.reduce((a, s) => a + (Number(s.cardFee) || 0), 0) * 100) / 100;
      const openingBalance = Number(register.openingBalance) || 0;

      // Dinheiro esperado na gaveta = saldo inicial + recebimentos em dinheiro (vendas + sinais) + reforços em dinheiro - saídas da gaveta.
      const expectedDinheiro = Math.round((openingBalance + byPM.dinheiro + manualCashIn - totalCashOut) * 100) / 100;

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
      const netTotal = Math.round((totalIn - totalOut) * 100) / 100;
      const closingBalance = Math.round((openingBalance + netTotal) * 100) / 100;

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
        profitVarejo,
        profitAtacado,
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
            totalFardo: 0,
            profitVarejo,
            profitAtacado,
            profitFardo: 0,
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
        console.log('[CashRegister.close] 409 — caixa já está fechado (dentro da transação), id:', registerId);
        return res.status(409).json({ error: 'Caixa já está fechado.', code: 'ALREADY_CLOSED' });
      }
      console.error('Erro ao fechar caixa', registerId, error);
      res.status(500).json({ error: error.message });
    }
  });

}
