// Cascos (garrafas retornáveis) pendentes com clientes. São criados no
// checkout (checkout.routes.js, passo 5.5) e encerrados aqui:
//  - devolução: o cliente traz os cascos; a caução proporcional sai do caixa
//    do operador como "Devolução de caução";
//  - "ficou com os cascos": encerra sem mexer no caixa (a caução fica).
import crypto from 'crypto';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { auditLog } from '../services/audit.js';
import { zodError } from '../utils/formatting.js';
import { paymentToCashType } from '../../shared/paymentMethods.js';
import { loanPending, refundFor } from '../../shared/bottles.js';
import { BOTTLE_DEPOSIT_OUT_PREFIX } from '../../shared/registerTotals.js';
import { withSerializableRetry } from '../utils/dbRetry.js';

const ReturnSchema = z.object({
  quantity: z.number().int().positive().max(100000),
  refundMethod: z.string().max(60).optional().nullable(),
});

/**
 * @param {import('express').Express} app
 * @param {{ prisma: any, io: any }} deps
 */
export function registerBottleRoutes(app, { prisma, io }) {
  app.get('/api/bottle-loans', requireAuth, async (req, res) => {
    try {
      const status = String(req.query.status || 'open');
      const loans = await prisma.bottleLoan.findMany({
        where: status === 'all' ? {} : { status: 'open' },
        orderBy: { createdAt: 'desc' },
        ...(status === 'all' ? { take: 2000 } : {}),
      });
      res.json(loans);
    } catch (error) {
      console.error('[BOTTLE LOANS]', error.message);
      res.status(500).json({ error: 'Erro ao carregar os cascos.' });
    }
  });

  app.post('/api/bottle-loans/:id/return', requireAuth, async (req, res) => {
    const parsed = ReturnSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zodError(parsed.error) });
    const id = req.params.id.toString();
    const refundMethod = parsed.data.refundMethod || 'Dinheiro';
    const session = req.sessionData;

    try {
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const loan = await tx.bottleLoan.findUnique({ where: { id } });
        if (!loan) throw new Error('Registro de cascos não encontrado.');
        if (loan.status !== 'open') throw new Error('Estes cascos já foram encerrados.');
        const pending = loanPending(loan);
        if (parsed.data.quantity > pending) throw new Error(`Só há ${pending} casco(s) pendente(s) neste registro.`);

        const refund = refundFor(loan, parsed.data.quantity);
        let register = null;
        if (refund > 0) {
          register = await tx.cashRegister.findFirst({
            where: { operatorId: session?.userId || '__none__', status: 'open' },
            orderBy: { openedAt: 'desc' },
          });
          if (!register) throw new Error('Abra o caixa para devolver a caução ao cliente.');
        }

        const returnedQty = (loan.returnedQty || 0) + parsed.data.quantity;
        const fullyReturned = returnedQty >= loan.quantity;
        const updated = await tx.bottleLoan.update({
          where: { id },
          data: { returnedQty, ...(fullyReturned ? { status: 'returned', closedAt: new Date() } : {}) },
        });

        if (refund > 0) {
          await tx.cashFlow.create({
            data: {
              id: `cf_caucao_dev_${id}_${crypto.randomBytes(4).toString('hex')}`,
              type: 'out',
              amount: refund,
              description: `${BOTTLE_DEPOSIT_OUT_PREFIX} - ${loan.customerName || 'cliente'}`,
              registerId: register.id,
              operatorId: session?.userId || null,
              paymentMethod: refundMethod,
              cashType: paymentToCashType(refundMethod),
            },
          });
        }
        return { loan: updated, refund };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'BOTTLE_LOAN_RETURNED', entityType: 'bottleLoan', entityId: id,
        newValue: { quantity: parsed.data.quantity, refund: result.refund, refundMethod: result.refund > 0 ? refundMethod : null, status: result.loan.status },
        ip: req.ip,
      });
      io.emit('data:changed', { model: 'bottleLoan' });
      if (result.refund > 0) io.emit('data:changed', { model: 'cashFlow' });
      res.json({ success: true, ...result });
    } catch (error) {
      console.error('[BOTTLE LOAN RETURN]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

  app.post('/api/bottle-loans/:id/keep', requireAuth, async (req, res) => {
    const id = req.params.id.toString();
    const session = req.sessionData;
    try {
      const loan = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const current = await tx.bottleLoan.findUnique({ where: { id } });
        if (!current) throw new Error('Registro de cascos não encontrado.');
        if (current.status !== 'open') throw new Error('Estes cascos já foram encerrados.');
        return tx.bottleLoan.update({ where: { id }, data: { status: 'kept', closedAt: new Date() } });
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'BOTTLE_LOAN_KEPT', entityType: 'bottleLoan', entityId: id,
        newValue: { pending: loanPending(loan), depositKept: loan.depositTotal }, ip: req.ip,
      });
      io.emit('data:changed', { model: 'bottleLoan' });
      res.json({ success: true, loan });
    } catch (error) {
      console.error('[BOTTLE LOAN KEEP]', error.message);
      res.status(400).json({ error: error.message });
    }
  });
}
