import { requireAuth, requirePermission, getAccessScope, getPermissionInfo } from '../middleware/auth.js';
import { getRequestSessionId } from '../middleware/session.js';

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
      const scope = await getAccessScope(req);
      if (!scope.canViewAll) {
        return res.status(403).json({ error: 'Apenas administradores podem zerar dados transacionais.' });
      }
      // Delete children before parents to respect FK constraints
      await prisma.cashFlow.deleteMany({});
      await prisma.cashRegister.deleteMany({});
      await prisma.returnItem.deleteMany({});
      await prisma.exchangeItem.deleteMany({});
      await prisma.productReturn.deleteMany({});
      await prisma.saleItem.deleteMany({});
      await prisma.sale.deleteMany({});
      await prisma.presaleItem.deleteMany({});
      await prisma.presale.deleteMany({});
      await prisma.consumptionItem.deleteMany({});
      await prisma.internalConsumption.deleteMany({});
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
