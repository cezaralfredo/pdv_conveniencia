import { requireAuth, requirePermission, getPermissionInfo } from '../middleware/auth.js';
import { getRequestSessionId } from '../middleware/session.js';
import { auditLog } from '../services/audit.js';

export function registerAdminRoutes(app, { prisma, io }) {

  // ---------- BACKUP COMPLETO VIA API ----------
  // Aceita X-Session-Id (usuário logado) OU X-Backup-Secret (chave permanente para cron)
  app.get('/api/backup', async (req, res) => {
    const backupSecret = process.env.BACKUP_SECRET;
    const providedSecret = req.headers['x-backup-secret'];
    const sessionId = getRequestSessionId(req);

    const validSecret = backupSecret && providedSecret && providedSecret === backupSecret;
    // Sessão precisa ser de admin/gerente: o backup leva todos os clientes,
    // vendas e caixa — antes qualquer vendedor logado conseguia baixar.
    const validSession = sessionId && await (async () => {
      try {
        const s = await prisma.session.findUnique({ where: { id: sessionId } });
        if (!s || new Date(s.expiresAt) <= new Date()) return false;
        return (await getPermissionInfo(s.userId)).isAdmin;
      } catch { return false; }
    })();

    if (!validSecret && !validSession) {
      return res.status(401).json({ error: 'Não autorizado.' });
    }
    try {
      // Tabelas que antes ficavam de fora do backup (um restore perdia Contas a
      // Pagar/Receber, movimentação de estoque, kits, pedidos de compra,
      // funcionários/vales e o registro de estornos do caixa).
      const [
        payables, receivables, stockMovements, kitItems, purchaseOrders,
        employees, employeeAdvances, employeeSettlements, cashFlowVoids,
      ] = await Promise.all([
        prisma.payable.findMany(),
        prisma.receivable.findMany(),
        prisma.stockMovement.findMany(),
        prisma.kitItem.findMany(),
        prisma.purchaseOrder.findMany({ include: { items: true } }),
        prisma.employee.findMany(),
        prisma.employeeAdvance.findMany(),
        prisma.employeeSettlement.findMany(),
        prisma.cashFlowVoid.findMany(),
      ]);

      const [
        products, customers, sales, registers, cashflows,
        users, settings, categories, units, returns,
        consumptions, presales, roles, authLogs,
      ] = await Promise.all([
        prisma.product.findMany({ include: { purchaseHistory: true } }),
        prisma.customer.findMany(),
        prisma.sale.findMany({ include: { items: true } }),
        prisma.cashRegister.findMany({ include: { flows: true } }),
        prisma.cashFlow.findMany(),
        prisma.user.findMany({ select: { id: true, name: true, username: true, active: true, roleId: true, createdAt: true } }),
        prisma.companySettings.findFirst(),
        prisma.category.findMany(),
        prisma.unit.findMany(),
        prisma.productReturn.findMany({ include: { returnItems: true, exchangeItems: true } }),
        prisma.internalConsumption.findMany({ include: { items: true } }),
        prisma.presale.findMany({ include: { items: true } }),
        prisma.role.findMany(),
        prisma.managerAuthLog.findMany().catch(() => []),
      ]);

      const backup = {
        version: '2.0',
        timestamp: new Date().toISOString(),
        server: process.env.DATABASE_URL?.split('@')[1] || 'unknown',
        counts: {
          products: products.length,
          customers: customers.length,
          sales: sales.length,
          registers: registers.length,
          cashflows: cashflows.length,
          users: users.length,
        },
        data: {
          products,
          customers,
          sales,
          cashRegisters: registers,
          cashFlows: cashflows,
          users,
          companySettings: settings,
          categories,
          units,
          productReturns: returns,
          internalConsumptions: consumptions,
          presales,
          roles,
          managerAuthLogs: authLogs,
          payables,
          receivables,
          stockMovements,
          kitItems,
          purchaseOrders,
          employees,
          employeeAdvances,
          employeeSettlements,
          cashFlowVoids,
        },
      };

      const filename = `backup_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.json(backup);

      console.log(`[BACKUP] Exportação completa gerada por ${req.sessionData?.username || 'desconhecido'}: ${products.length} produtos, ${sales.length} vendas`);
    } catch (error) {
      console.error('[BACKUP] Erro:', error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // ---------- ZERAR DADOS TRANSACIONAIS ----------
  app.delete('/api/transaction-data', requireAuth, async (req, res) => {
    try {
      // Só ADMIN (antes gerente também podia): apaga todo o histórico
      // financeiro de uma vez.
      const session = req.sessionData;
      const user = await prisma.user.findUnique({ where: { id: session.userId }, include: { role: true } });
      const isAdminRole = (user?.roleId || '').toLowerCase() === 'admin' || (user?.role?.name || '').toLowerCase().includes('admin');
      if (!isAdminRole) {
        return res.status(403).json({ error: 'Apenas administradores podem zerar dados transacionais.' });
      }
      const counts = { sales: await prisma.sale.count(), cashFlows: await prisma.cashFlow.count(), registers: await prisma.cashRegister.count() };
      // Tudo ou nada — antes eram deletes soltos: uma falha no meio deixava
      // metade do histórico apagado. Filhos antes dos pais (FKs).
      await prisma.$transaction([
        prisma.cashFlow.deleteMany({}),
        prisma.cashRegister.deleteMany({}),
        prisma.returnItem.deleteMany({}),
        prisma.exchangeItem.deleteMany({}),
        prisma.productReturn.deleteMany({}),
        prisma.saleItem.deleteMany({}),
        prisma.sale.deleteMany({}),
        prisma.presaleItem.deleteMany({}),
        prisma.presale.deleteMany({}),
        prisma.consumptionItem.deleteMany({}),
        prisma.internalConsumption.deleteMany({}),
      ]);
      auditLog({
        userId: session.userId, username: session.username,
        action: 'TRANSACTION_DATA_WIPED', meta: counts, ip: req.ip,
      });
      io.emit('data:changed');
      res.json({ success: true });
    } catch (error) {
      console.error('Erro ao zerar dados:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // Salva imagens comprimidas em lote — recebe [{id, imageUrl}] já processado pelo browser (Canvas).
  // Não altera nenhum outro campo do produto. Só atualiza imageUrl.
  app.post('/api/admin/compress-images', requireAuth, requirePermission('editar_produto'), async (req, res) => {
    try {
      const updates = req.body;
      if (!Array.isArray(updates) || updates.length === 0) {
        return res.status(400).json({ error: 'Esperado array [{id, imageUrl}]' });
      }
      let updated = 0;
      // Processa em lotes de 20 para não sobrecarregar o banco
      for (let i = 0; i < updates.length; i += 20) {
        const batch = updates.slice(i, i + 20).filter(u => u.id && typeof u.imageUrl === 'string');
        await Promise.all(
          batch.map(({ id, imageUrl }) =>
            prisma.product.update({ where: { id }, data: { imageUrl } })
              .then(() => { updated++; })
              .catch(() => {})
          )
        );
      }
      res.json({ updated });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

}
