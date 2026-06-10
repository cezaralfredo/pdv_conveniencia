import crypto from 'crypto';
import { requireAuth, getAccessScope } from '../middleware/auth.js';
import { auditLog } from '../services/audit.js';

export function registerCashFlowRoutes(app, { prisma, io }) {

  // ============================================================
  app.delete('/api/cashFlow/:id', requireAuth, (req, res) => {
    return res.status(400).json({
      error: 'Lançamentos financeiros não podem ser excluídos diretamente.',
      hint: 'Use POST /api/cashFlow/:id/void com { reason: "motivo" } para criar um estorno.'
    });
  });

  // Estorno de lançamento: marca como anulado + cria lançamento inverso
  app.post('/api/cashFlow/:id/void', requireAuth, async (req, res) => {
    const { reason } = req.body;
    const session = req.sessionData;

    if (!reason?.trim()) {
      return res.status(400).json({ error: 'Motivo do estorno é obrigatório.' });
    }

    try {
      const original = await prisma.cashFlow.findUnique({ where: { id: req.params.id } });
      if (!original) return res.status(404).json({ error: 'Lançamento não encontrado.' });
      if (original.voided) return res.status(400).json({ error: 'Lançamento já foi estornado.' });

      // Sprint 3B: operador comum só pode estornar lançamentos do próprio caixa
      const voidScope = await getAccessScope(req);
      if (!voidScope.canViewAll && original.operatorId && original.operatorId !== voidScope.userId) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'CASHFLOW_VOID_BLOCKED', entityType: 'cashFlow', entityId: original.id,
          meta: { reason: 'not_owner', flowOperatorId: original.operatorId }, ip: req.ip
        });
        return res.status(403).json({ error: 'Você não tem permissão para estornar este lançamento.' });
      }

      const reversalId = `${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const voidId     = `void_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

      await prisma.$transaction([
        // Marca o original como anulado (imutabilidade — apenas flag, nunca delete)
        prisma.$executeRawUnsafe(
          `UPDATE "CashFlow" SET "voided"=true, "voidedAt"=NOW(), "voidedBy"=$1, "voidedReason"=$2 WHERE "id"=$3`,
          session?.username || null, reason, original.id
        ),
        // Lançamento inverso (entry de reversão no livro-caixa)
        prisma.$executeRawUnsafe(
          `INSERT INTO "CashFlow" ("id","type","amount","description","registerId","paymentMethod","cashType","reversalOf","date")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())`,
          reversalId,
          original.type === 'in' ? 'out' : 'in',
          original.amount,
          `ESTORNO: ${original.description} — ${reason}`,
          original.registerId,
          original.paymentMethod,
          original.cashType || 'other',
          original.id
        ),
        // Registro de auditoria de void
        prisma.$executeRawUnsafe(
          `INSERT INTO "CashFlowVoid" ("id","originalEntryId","voidedBy","reason","reversalEntryId")
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT ("originalEntryId") DO NOTHING`,
          voidId, original.id, session?.username || null, reason, reversalId
        ),
      ]);

      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'CASHFLOW_VOIDED', entityType: 'cashFlow', entityId: original.id,
        meta: { reason, reversalId, amount: original.amount, type: original.type },
        ip: req.ip
      });

      io.emit('data:changed', { model: 'cashFlow' });
      res.json({ success: true, reversalId });
    } catch (error) {
      console.error('[VOID CASHFLOW]', error.message);
      res.status(500).json({ error: error.message });
    }
  });

}
