import crypto from 'crypto';
import { requireAuth } from '../middleware/auth.js';
import { safeParseFloat } from '../utils/parsing.js';

// ============================================================
// CONTAS A PAGAR / CONTAS A RECEBER — ações atômicas
// Pagar uma conta ou receber um pagamento sempre gera, na MESMA
// transação, um lançamento imutável no livro-caixa (CashFlow) —
// nunca fica "pago" sem rastro no caixa, nem lançamento de caixa
// órfão sem a conta correspondente marcada.
// ============================================================
export function registerFinanceAccountsRoutes(app, { prisma, io }) {

  // Paga uma conta pendente — cria CashFlow 'out' e marca o Payable como pago
  app.post('/api/payables/:id/pay', requireAuth, async (req, res) => {
    const id = req.params.id.toString();
    const session = req.sessionData;
    const paidAmount = req.body?.amount != null ? safeParseFloat(req.body.amount) : null;

    try {
      const result = await prisma.$transaction(async (tx) => {
        const payable = await tx.payable.findUnique({ where: { id } });
        if (!payable) throw new Error('Conta não encontrada.');
        if (payable.status === 'paid') return { alreadyPaid: true, payable };

        const amount = paidAmount != null && paidAmount > 0 ? paidAmount : payable.amount;

        // Anexa ao caixa aberto do operador, se houver — senão fica "fora do caixa"
        // (mesmo padrão usado pelo Consumo Interno para pagamentos sem caixa aberto)
        const openRegister = session?.userId
          ? await tx.cashRegister.findFirst({ where: { operatorId: session.userId, status: 'open' } })
          : null;

        const cashFlowId = crypto.randomUUID();
        await tx.cashFlow.create({
          data: {
            id: cashFlowId,
            type: 'out',
            amount,
            description: `Contas a Pagar: ${payable.description}${payable.supplier ? ` (${payable.supplier})` : ''}`,
            registerId: openRegister?.id || null,
            operatorId: session?.userId || null,
            cashType: 'other',
          },
        });

        const updated = await tx.payable.update({
          where: { id },
          data: { status: 'paid', paidAt: new Date(), paidAmount: amount, cashFlowId },
        });

        return { alreadyPaid: false, payable: updated };
      }, { isolationLevel: 'Serializable', timeout: 15000 });

      if (!result.alreadyPaid) {
        io.emit('data:changed', { model: 'payable' });
        io.emit('data:changed', { model: 'cashFlow' });
      }
      res.json({ success: true, ...result });
    } catch (error) {
      console.error('[PAYABLE PAY]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

  // Recebe um pagamento pendente — cria CashFlow 'in' e marca o Receivable como recebido
  app.post('/api/receivables/:id/receive', requireAuth, async (req, res) => {
    const id = req.params.id.toString();
    const session = req.sessionData;
    const receivedAmount = req.body?.amount != null ? safeParseFloat(req.body.amount) : null;
    const paymentMethod = req.body?.paymentMethod || null;

    try {
      const result = await prisma.$transaction(async (tx) => {
        const receivable = await tx.receivable.findUnique({ where: { id } });
        if (!receivable) throw new Error('Conta não encontrada.');
        if (receivable.status === 'received') return { alreadyReceived: true, receivable };

        const amount = receivedAmount != null && receivedAmount > 0 ? receivedAmount : receivable.amount;

        const openRegister = session?.userId
          ? await tx.cashRegister.findFirst({ where: { operatorId: session.userId, status: 'open' } })
          : null;

        const cashFlowId = crypto.randomUUID();
        await tx.cashFlow.create({
          data: {
            id: cashFlowId,
            type: 'in',
            amount,
            description: `Contas a Receber: ${receivable.description}${receivable.customerName ? ` (${receivable.customerName})` : ''}`,
            registerId: openRegister?.id || null,
            operatorId: session?.userId || null,
            paymentMethod: paymentMethod || undefined,
            cashType: 'other',
          },
        });

        const updated = await tx.receivable.update({
          where: { id },
          data: { status: 'received', receivedAt: new Date(), receivedAmount: amount, cashFlowId },
        });

        return { alreadyReceived: false, receivable: updated };
      }, { isolationLevel: 'Serializable', timeout: 15000 });

      if (!result.alreadyReceived) {
        io.emit('data:changed', { model: 'receivable' });
        io.emit('data:changed', { model: 'cashFlow' });
      }
      res.json({ success: true, ...result });
    } catch (error) {
      console.error('[RECEIVABLE RECEIVE]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

}
