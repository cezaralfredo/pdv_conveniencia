import { z } from 'zod';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { auditLog } from '../services/audit.js';
import { zodError } from '../utils/formatting.js';
import { paymentToCashType } from '../../shared/paymentMethods.js';
import { withSerializableRetry } from '../utils/dbRetry.js';

// ============================================================
// FUNCIONÁRIOS E VALES
// Só admin/gerente (requirePermission trata os dois como admin; outro papel
// só entra se tiver 'vales' explicitamente). Vale nunca é apagado: é anulado,
// e o lançamento de caixa gerado junto é estornado — mesma regra de
// imutabilidade do CashFlow. Cada ação que mexe em dinheiro roda numa única
// transação Serializable e é idempotente pelo id gerado no cliente.
// ============================================================

const round2 = (n) => Math.round(n * 100) / 100;

const EmployeeSchema = z.object({
  id: z.string().min(1).max(100).optional(),
  name: z.string().trim().min(1, 'Nome obrigatório').max(200),
  phone: z.string().max(30).nullish(),
  jobTitle: z.string().max(100).nullish(),
  baseSalary: z.number().nonnegative().nullish(),
  userId: z.string().max(100).nullish(),
  active: z.boolean().optional(),
});

const AdvanceSchema = z.object({
  id: z.string().min(1).max(100),
  employeeId: z.string().min(1),
  amount: z.number().positive('Valor deve ser maior que zero'),
  paymentMethod: z.enum(['Dinheiro', 'Pix']),
  notes: z.string().max(500).nullish(),
  registerId: z.string().min(1).nullish(),
  authorizedBy: z.string().max(200).nullish(),
});

const VoidSchema = z.object({
  reason: z.string().trim().min(1, 'Motivo obrigatório').max(500),
});

const FinalizeSchema = z.object({
  mode: z.enum(['deducted', 'repaid']),
  // só para 'repaid': como o funcionário devolveu e em qual caixa entra
  paymentMethod: z.enum(['Dinheiro', 'Pix']).nullish(),
  registerId: z.string().min(1).nullish(),
  notes: z.string().max(500).nullish(),
});

const SettleSchema = z.object({
  id: z.string().min(1).max(100),
  grossSalary: z.number().nonnegative().nullish(),
  createPayable: z.boolean().optional().default(false),
  dueDate: z.string().nullish(),
  notes: z.string().max(500).nullish(),
});

export function registerEmployeeRoutes(app, { prisma, io }) {
  const guard = [requireAuth, requirePermission('vales')];

  app.get('/api/employees', ...guard, async (req, res) => {
    try {
      res.json(await prisma.employee.findMany({ orderBy: { name: 'asc' } }));
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // Cria ou atualiza — não existe exclusão: funcionário que saiu é desativado,
  // pra não perder o histórico de vales dele.
  app.post('/api/employees', ...guard, async (req, res) => {
    const parsed = EmployeeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zodError(parsed.error) });
    const { id, ...data } = parsed.data;
    try {
      const employee = id
        ? await prisma.employee.upsert({ where: { id }, update: data, create: { id, ...data } })
        : await prisma.employee.create({ data });
      io.emit('data:changed', { model: 'employee' });
      res.json({ success: true, employee });
    } catch (error) { res.status(400).json({ error: error.message }); }
  });

  app.get('/api/employee-advances', ...guard, async (req, res) => {
    try {
      res.json(await prisma.employeeAdvance.findMany({ orderBy: { date: 'desc' } }));
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  app.get('/api/employee-settlements', ...guard, async (req, res) => {
    try {
      res.json(await prisma.employeeSettlement.findMany({ orderBy: { createdAt: 'desc' } }));
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // Registra um vale: cria o vale E a saída no livro-caixa na mesma transação.
  // Sem caixa selecionado, a saída fica "fora do caixa" (registerId null) —
  // mesmo padrão de Contas a Pagar — pra não afetar a gaveta de ninguém, mas
  // ainda contar como saída nos relatórios.
  app.post('/api/employee-advances', ...guard, async (req, res) => {
    const parsed = AdvanceSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zodError(parsed.error) });
    const { id, employeeId, paymentMethod, notes, registerId, authorizedBy } = parsed.data;
    const amount = round2(parsed.data.amount);
    const session = req.sessionData;

    try {
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const existing = await tx.employeeAdvance.findUnique({ where: { id } });
        if (existing) return { alreadyProcessed: true, advance: existing };

        const employee = await tx.employee.findUnique({ where: { id: employeeId } });
        if (!employee) throw new Error('Funcionário não encontrado.');
        if (!employee.active) throw new Error('Funcionário está desativado.');

        let register = null;
        if (registerId) {
          register = await tx.cashRegister.findUnique({ where: { id: registerId } });
          if (!register || register.status !== 'open') throw new Error('O caixa selecionado não está aberto.');
        }

        // O vale é gravado ANTES da saída de caixa de propósito: é a mesma
        // chave lida no findUnique acima, então numa corrida com o mesmo id o
        // Postgres (Serializable) devolve conflito de serialização — que o
        // withSerializableRetry refaz e cai no `existing`. Gravando o CashFlow
        // primeiro, o perdedor batia em unique violation no id do CashFlow,
        // que não é retentado, e voltava erro 400.
        const cashFlowId = `cf_vale_${id}`;
        const advance = await tx.employeeAdvance.create({
          data: {
            id, employeeId, amount, paymentMethod,
            notes: notes || null,
            registerId: register?.id || null,
            cashFlowId,
            createdBy: session?.username || null,
            authorizedBy: authorizedBy || null,
          },
        });

        await tx.cashFlow.create({
          data: {
            id: cashFlowId,
            type: 'out',
            amount,
            description: `Vale funcionário: ${employee.name}${notes ? ` — ${notes}` : ''}`,
            registerId: register?.id || null,
            operatorId: register?.operatorId || session?.userId || null,
            paymentMethod,
            cashType: paymentToCashType(paymentMethod),
          },
        });
        return { alreadyProcessed: false, advance };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      if (!result.alreadyProcessed) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'EMPLOYEE_ADVANCE_CREATED', entityType: 'employeeAdvance', entityId: id,
          newValue: { employeeId, amount, paymentMethod, registerId: result.advance.registerId }, ip: req.ip,
        });
        io.emit('data:changed', { model: 'employeeAdvance' });
        io.emit('data:changed', { model: 'cashFlow' });
      }
      res.json({ success: true, ...result });
    } catch (error) {
      console.error('[EMPLOYEE ADVANCE]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

  // Anula um vale ainda em aberto: marca o vale como anulado e estorna a
  // saída de caixa (flag voided + lançamento inverso), nunca apaga.
  app.post('/api/employee-advances/:id/void', ...guard, async (req, res) => {
    const parsed = VoidSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zodError(parsed.error) });
    const { reason } = parsed.data;
    const id = req.params.id.toString();
    const session = req.sessionData;

    try {
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const advance = await tx.employeeAdvance.findUnique({ where: { id } });
        if (!advance) throw new Error('Vale não encontrado.');
        if (advance.status === 'voided') return { alreadyVoided: true, advance };
        if (advance.status === 'settled') throw new Error('Este vale já foi descontado num fechamento e não pode ser anulado.');
        if (advance.status === 'repaid') throw new Error('Este vale já foi pago pelo funcionário e não pode ser anulado.');

        if (advance.cashFlowId) {
          const original = await tx.cashFlow.findUnique({ where: { id: advance.cashFlowId } });
          if (original && !original.voided) {
            const reversalId = `cf_vale_void_${advance.id}`;
            await tx.cashFlow.update({
              where: { id: original.id },
              data: { voided: true, voidedAt: new Date(), voidedBy: session?.username || null, voidedReason: reason },
            });
            await tx.cashFlow.create({
              data: {
                id: reversalId,
                type: original.type === 'in' ? 'out' : 'in',
                amount: original.amount,
                description: `ESTORNO: ${original.description} — ${reason}`,
                registerId: original.registerId,
                operatorId: original.operatorId,
                paymentMethod: original.paymentMethod,
                cashType: original.cashType || 'other',
                reversalOf: original.id,
              },
            });
            await tx.cashFlowVoid.create({
              data: {
                id: `void_vale_${advance.id}`,
                originalEntryId: original.id,
                voidedBy: session?.username || null,
                reason,
                reversalEntryId: reversalId,
              },
            });
          }
        }

        const updated = await tx.employeeAdvance.update({
          where: { id },
          data: { status: 'voided', voidedAt: new Date(), voidedBy: session?.username || null, voidedReason: reason },
        });
        return { alreadyVoided: false, advance: updated };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      if (!result.alreadyVoided) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'EMPLOYEE_ADVANCE_VOIDED', entityType: 'employeeAdvance', entityId: id,
          meta: { reason, amount: result.advance.amount }, ip: req.ip,
        });
        io.emit('data:changed', { model: 'employeeAdvance' });
        io.emit('data:changed', { model: 'cashFlow' });
      }
      res.json({ success: true, ...result });
    } catch (error) {
      console.error('[EMPLOYEE ADVANCE VOID]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

  // Finaliza UM vale em aberto:
  //  - 'deducted': descontado do salário (status settled, sem mexer em dinheiro
  //    — o vale já saiu do caixa quando foi dado);
  //  - 'repaid': o funcionário devolveu o dinheiro (status repaid) e entra no
  //    livro-caixa, no caixa escolhido ou "fora do caixa" (registerId null).
  // Idempotente: finalizar de novo um vale já finalizado só devolve o estado.
  app.post('/api/employee-advances/:id/finalize', ...guard, async (req, res) => {
    const parsed = FinalizeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zodError(parsed.error) });
    const { mode, paymentMethod, registerId, notes } = parsed.data;
    if (mode === 'repaid' && !paymentMethod) {
      return res.status(400).json({ error: 'Informe como o funcionário pagou (Dinheiro ou Pix).' });
    }
    const id = req.params.id.toString();
    const session = req.sessionData;

    try {
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const advance = await tx.employeeAdvance.findUnique({ where: { id }, include: { employee: true } });
        if (!advance) throw new Error('Vale não encontrado.');
        if (advance.status === 'settled' || advance.status === 'repaid') {
          const { employee, ...plain } = advance;
          return { alreadyFinalized: true, advance: plain };
        }
        if (advance.status === 'voided') throw new Error('Este vale foi anulado e não pode ser finalizado.');

        const finalizedAt = new Date();
        const finalizedBy = session?.username || null;

        if (mode === 'deducted') {
          const updated = await tx.employeeAdvance.update({
            where: { id },
            data: { status: 'settled', finalizeMode: 'deducted', finalizedAt, finalizedBy },
          });
          return { alreadyFinalized: false, advance: updated };
        }

        let register = null;
        if (registerId) {
          register = await tx.cashRegister.findUnique({ where: { id: registerId } });
          if (!register || register.status !== 'open') throw new Error('O caixa selecionado não está aberto.');
        }
        // Vale atualizado ANTES da entrada de caixa (mesmo motivo do POST de
        // vale: numa corrida, o conflito cai no retry e não em unique violation)
        const cashFlowId = `cf_vale_pago_${id}`;
        const updated = await tx.employeeAdvance.update({
          where: { id },
          data: {
            status: 'repaid', finalizeMode: 'repaid', finalizedAt, finalizedBy,
            repaidMethod: paymentMethod, repaidCashFlowId: cashFlowId,
          },
        });
        await tx.cashFlow.create({
          data: {
            id: cashFlowId,
            type: 'in',
            amount: advance.amount,
            description: `Devolução de vale: ${advance.employee.name}${notes ? ` — ${notes}` : ''}`,
            registerId: register?.id || null,
            operatorId: register?.operatorId || session?.userId || null,
            paymentMethod,
            cashType: paymentToCashType(paymentMethod),
          },
        });
        return { alreadyFinalized: false, advance: updated };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      if (!result.alreadyFinalized) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'EMPLOYEE_ADVANCE_FINALIZED', entityType: 'employeeAdvance', entityId: id,
          newValue: { mode, paymentMethod: paymentMethod || null, registerId: registerId || null, amount: result.advance.amount }, ip: req.ip,
        });
        io.emit('data:changed', { model: 'employeeAdvance' });
        if (mode === 'repaid') io.emit('data:changed', { model: 'cashFlow' });
      }
      res.json({ success: true, ...result });
    } catch (error) {
      console.error('[EMPLOYEE ADVANCE FINALIZE]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

  // Fechamento de período: marca todos os vales em aberto do funcionário como
  // descontados e, se pedido, gera a Conta a Pagar do salário líquido
  // (bruto − vales). A saída de caixa do salário só acontece quando essa
  // conta for paga — os vales já saíram do caixa quando foram dados, então
  // nada é contado duas vezes.
  app.post('/api/employees/:id/settle', ...guard, async (req, res) => {
    const parsed = SettleSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zodError(parsed.error) });
    const { id: settlementId, createPayable, dueDate, notes } = parsed.data;
    const grossSalary = parsed.data.grossSalary != null ? round2(parsed.data.grossSalary) : null;
    const employeeId = req.params.id.toString();
    const session = req.sessionData;

    if (createPayable && !(grossSalary > 0)) {
      return res.status(400).json({ error: 'Informe o salário bruto para gerar a conta a pagar.' });
    }
    const due = dueDate ? new Date(dueDate) : new Date();
    if (Number.isNaN(due.getTime())) return res.status(400).json({ error: 'Data de vencimento inválida.' });

    try {
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const existing = await tx.employeeSettlement.findUnique({ where: { id: settlementId } });
        if (existing) return { alreadyProcessed: true, settlement: existing, payable: null };

        const employee = await tx.employee.findUnique({ where: { id: employeeId } });
        if (!employee) throw new Error('Funcionário não encontrado.');

        const openAdvances = await tx.employeeAdvance.findMany({ where: { employeeId, status: 'open' } });
        if (openAdvances.length === 0 && !createPayable) {
          throw new Error('Nenhum vale em aberto para este funcionário.');
        }

        const totalAdvances = round2(openAdvances.reduce((s, a) => s + a.amount, 0));
        const netAmount = grossSalary != null ? round2(grossSalary - totalAdvances) : null;

        // Fechamento gravado ANTES da Conta a Pagar — mesma razão do vale acima
        // (corrida com o mesmo id vira conflito de serialização retentável).
        const willCreatePayable = createPayable && netAmount > 0;
        const payableId = willCreatePayable ? `payable_settle_${settlementId}` : null;
        const settlement = await tx.employeeSettlement.create({
          data: {
            id: settlementId, employeeId,
            advanceCount: openAdvances.length,
            totalAdvances, grossSalary, netAmount,
            payableId,
            notes: notes || null,
            createdBy: session?.username || null,
          },
        });

        let payable = null;
        if (willCreatePayable) {
          payable = await tx.payable.create({
            data: {
              id: payableId,
              description: `Salário ${employee.name}${totalAdvances > 0 ? ` (bruto ${grossSalary.toFixed(2)} − vales ${totalAdvances.toFixed(2)})` : ''}`,
              supplier: employee.name,
              category: 'salario',
              amount: netAmount,
              dueDate: due,
              status: 'pending',
              notes: notes || null,
              createdBy: session?.username || null,
            },
          });
        }

        if (openAdvances.length > 0) {
          await tx.employeeAdvance.updateMany({
            where: { id: { in: openAdvances.map(a => a.id) }, status: 'open' },
            data: { status: 'settled', settlementId },
          });
        }
        return { alreadyProcessed: false, settlement, payable };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      if (!result.alreadyProcessed) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'EMPLOYEE_SETTLED', entityType: 'employeeSettlement', entityId: settlementId,
          newValue: {
            employeeId, advanceCount: result.settlement.advanceCount,
            totalAdvances: result.settlement.totalAdvances, netAmount: result.settlement.netAmount,
            payableId: result.settlement.payableId,
          },
          ip: req.ip,
        });
        io.emit('data:changed', { model: 'employeeAdvance' });
        if (result.payable) io.emit('data:changed', { model: 'payable' });
      }
      res.json({ success: true, ...result });
    } catch (error) {
      console.error('[EMPLOYEE SETTLE]', error.message);
      res.status(400).json({ error: error.message });
    }
  });
}
