import crypto from 'crypto';
import { z } from 'zod';
import { requireAuth, getAccessScope } from '../middleware/auth.js';
import { auditLog } from '../services/audit.js';
import { zodError } from '../utils/formatting.js';
import { paymentToCashType } from '../../shared/paymentMethods.js';
import { withSerializableRetry } from '../utils/dbRetry.js';
import { requireManagerApproval } from '../services/managerApproval.js';
import { verifyOfflineApproval, logOfflineApproval, offlinePayload } from '../services/offlineApproval.js';

const ManualEntrySchema = z.object({
  id: z.string().min(1).max(100),
  type: z.enum(['in', 'out']),
  amount: z.number().positive('Valor deve ser maior que zero'),
  description: z.string().trim().min(1, 'Descrição obrigatória').max(300),
  registerId: z.string().min(1),
  paymentMethod: z.string().max(50).nullish(),
  managerApprovalToken: z.string().max(200).optional(),
  // Lançamento feito no app desktop SEM INTERNET (fila offline): a senha do
  // gerente foi conferida no computador e vem a prova — ver offlineApproval.js.
  offline: z.boolean().optional(),
  date: z.string().max(40).optional(),
  offlineApproval: z.object({
    credId: z.string().min(1).max(100),
    proof: z.string().regex(/^[0-9a-f]{64}$/),
    approvedAt: z.string().max(40).optional(),
  }).optional(),
});

// Data informada pelo app para lançamento offline: válida, não no futuro e
// no máximo 30 dias atrás. Fora disso, vale a hora do servidor.
const offlineDate = (value) => {
  if (!value) return undefined;
  const d = new Date(value);
  const t = d.getTime();
  if (!Number.isFinite(t)) return undefined;
  const now = Date.now();
  if (t > now + 5 * 60_000 || t < now - 30 * 24 * 3600_000) return undefined;
  return d;
};

export function registerCashFlowRoutes(app, { prisma, io }) {

  // Lançamento manual do Caixa (reforço, retirada, sangria). A senha do
  // gerente era pedida só na tela — pela API qualquer operador lançava uma
  // "retirada" e o dinheiro esperado na gaveta caía, escondendo um desvio.
  // Agora: aprovação do gerente conferida aqui (admin/gerente passa direto),
  // só no caixa aberto do próprio operador, idempotente pelo id.
  app.post('/api/cashFlow/manual', requireAuth, async (req, res) => {
    const parsed = ManualEntrySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zodError(parsed.error) });
    const { id, type, description, registerId, paymentMethod, managerApprovalToken, offlineApproval } = parsed.data;
    const amount = Math.round(parsed.data.amount * 100) / 100;
    const session = req.sessionData;
    const isOffline = parsed.data.offline === true;

    try {
      // Autorização feita sem internet: confere a prova contra a senha do banco
      // ANTES da transação (scrypt é lento). Já processado → idempotente abaixo.
      let offlineAuth = null;
      if (isOffline && offlineApproval && !managerApprovalToken) {
        const already = await prisma.cashFlow.findUnique({ where: { id }, select: { id: true } });
        if (!already) {
          offlineAuth = await verifyOfflineApproval(prisma, offlineApproval,
            offlinePayload.cashEntry({ id, type, amount: parsed.data.amount, registerId }));
          await logOfflineApproval(prisma, {
            session, approval: offlineApproval, result: offlineAuth,
            action: type === 'in' ? 'Entrada de Caixa' : 'Saída de Caixa',
            details: `${description} — R$ ${amount.toFixed(2).replace('.', ',')}`,
            location: 'Caixa',
          });
          if (!offlineAuth) {
            return res.status(403).json({ error: 'Senha do gerente usada sem internet não confere (pode ter sido trocada). Peça a aprovação de novo.' });
          }
        }
      }

      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const existing = await tx.cashFlow.findUnique({ where: { id } });
        if (existing) return { alreadyProcessed: true, entry: existing };

        const register = await tx.cashRegister.findUnique({ where: { id: registerId } });
        if (!register || register.status !== 'open') throw new Error('O caixa não está aberto.');
        const scope = await getAccessScope(req);
        if (!scope.canViewAll && register.operatorId && register.operatorId !== session.userId) {
          throw Object.assign(new Error('Você só pode lançar no seu próprio caixa.'), { status: 403 });
        }
        if (!offlineAuth) {
          await requireManagerApproval(tx, { userId: session.userId, token: managerApprovalToken, entityId: id });
        }

        const date = isOffline ? offlineDate(parsed.data.date) : undefined;
        const entry = await tx.cashFlow.create({
          data: {
            id, type, amount, description, registerId,
            ...(date ? { date } : {}),
            operatorId: session.userId,
            paymentMethod: paymentMethod || null,
            cashType: paymentToCashType(paymentMethod),
          },
        });
        return { alreadyProcessed: false, entry };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      if (!result.alreadyProcessed) {
        auditLog({
          userId: session.userId, username: session.username,
          action: 'CASHFLOW_CREATED', entityType: 'cashFlow', entityId: id,
          newValue: {
            type, amount, description, registerId, manual: true,
            ...(isOffline ? { offline: true, authorizedBy: offlineAuth?.authorizerName || null } : {}),
          }, ip: req.ip,
        });
        io.emit('data:changed', { model: 'cashFlow' });
      }
      res.json({ success: true, ...result });
    } catch (error) {
      res.status(error.status || 400).json({ error: error.message });
    }
  });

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
